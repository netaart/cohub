import * as z from "zod";
import { defineAction, ServiceResponseError, type ConnectorActionDefinition, type ConnectorContext } from "../connector.js";
import { feishuData } from "./api.js";
import { batchOf, currentUserId, invalid, time } from "./refs.js";

const MAX_CALENDAR_DAYS = 40;

type TimeInfo = { timestamp?: string; date?: string };
type FeishuEvent = { event_id?: string; summary?: string; start_time?: TimeInfo; end_time?: TimeInfo; app_link?: string };
type EventFields = { summary?: string; description?: string; start?: string; end?: string; timezone?: string; location?: string; reminders?: number[] };

function timeWindow(input: { start: string; end: string }, maxDays?: number) {
  const start = Date.parse(input.start);
  const end = Date.parse(input.end);
  if (end <= start) throw invalid("end must be after start");
  if (maxDays && end - start >= maxDays * 86_400_000) throw invalid(`The window must be shorter than ${maxDays} days: split it into several calls`);
  return { start, end };
}

async function calendarOf(context: ConnectorContext, calendar: string | undefined): Promise<string> {
  if (calendar) return calendar;
  const data = await feishuData(context, "/calendar/v4/calendars/primary", { method: "POST", body: {} });
  const id = (data.calendars as { calendar?: { calendar_id?: string } }[] | undefined)?.[0]?.calendar?.calendar_id;
  if (!id) throw new ServiceResponseError(502, "Feishu returned no primary calendar", data);
  return id;
}

const eventPath = (calendarId: string, eventId: string) =>
  `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;

const timeOf = (info: TimeInfo | undefined) => info?.date ?? (info?.timestamp ? new Date(Number(info.timestamp) * 1000).toISOString() : null);

const eventOf = (calendarId: string, event: FeishuEvent) => ({
  calendarId,
  eventId: event.event_id ?? null,
  summary: event.summary ?? null,
  start: timeOf(event.start_time),
  end: timeOf(event.end_time),
  appLink: event.app_link ?? null,
});

function eventBody(input: EventFields) {
  const at = (value: string) => ({ timestamp: String(Math.floor(Date.parse(value) / 1000)), timezone: input.timezone });
  return {
    summary: input.summary,
    description: input.description,
    start_time: input.start === undefined ? undefined : at(input.start),
    end_time: input.end === undefined ? undefined : at(input.end),
    location: input.location === undefined ? undefined : { name: input.location },
    reminders: input.reminders?.map((minutes) => ({ minutes })),
  };
}

async function invite(context: ConnectorContext, path: string, attendees: string[], notify: boolean | undefined) {
  await feishuData(context, `${path}/attendees`, {
    method: "POST",
    query: { user_id_type: "open_id" },
    body: { attendees: attendees.map((userId) => ({ type: "user", user_id: userId })), need_notification: notify },
  });
}

async function inviteAfterSave(context: ConnectorContext, path: string, attendees: string[], notify: boolean | undefined) {
  try {
    await invite(context, path, attendees, notify);
    return { invited: attendees.length };
  } catch (error) {
    return { invited: 0, inviteError: `${error instanceof Error ? error.message : String(error)}; invite them with update_event` };
  }
}

const calendarRef = z.string().min(1).optional().describe("Calendar id; defaults to the user's primary calendar");
const eventRef = { calendar: calendarRef, eventId: z.string().min(1) };
const attendees = batchOf(z.string().min(1), 1000, "attendees").describe("open_ids to invite");
const notify = z.boolean().optional().describe("Notify attendees in Feishu; default true");
const eventFields = {
  description: z.string().max(40960).optional(),
  timezone: z.string().min(1).optional().describe("IANA time zone the event shows in; Feishu defaults to Asia/Shanghai"),
  location: z.string().min(1).max(512).optional().describe("Place name"),
  reminders: z.array(z.number().int().min(-20160).max(20160)).optional().describe("Minutes before the start; these remind only the user"),
};

export const calendarActions: Record<string, ConnectorActionDefinition> = {
  list_calendar_events: defineAction({
    description: `Events in a calendar between two times. Recurring events are expanded into occurrences. The window must be shorter than ${MAX_CALENDAR_DAYS} days and returns at most 1000 events, unpaged.`,
    effect: "read",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:read"],
    input: z.object({ calendar: calendarRef, start: time, end: time }),
    async run(context, input) {
      const { start, end } = timeWindow(input, MAX_CALENDAR_DAYS);
      const calendarId = await calendarOf(context, input.calendar);
      const data = await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/instance_view`, {
        query: { start_time: Math.floor(start / 1000), end_time: Math.floor(end / 1000), user_id_type: "open_id" },
      });
      return { calendarId, items: Array.isArray(data.items) ? data.items : [] };
    },
  }),
  get_freebusy: defineAction({
    description: "Busy slots on the primary calendars of the user, or of up to 10 given users, between two times.",
    effect: "read",
    scopes: ["calendar:calendar.free_busy:read"],
    input: z.object({
      users: z.array(z.string().min(1)).min(1).max(10).optional().describe("open_ids; defaults to the connected user"),
      start: time,
      end: time,
    }),
    async run(context, input) {
      const { start, end } = timeWindow(input);
      const users = input.users ?? [await currentUserId(context)];
      return {
        users: await Promise.all(users.map(async (userId) => {
          const data = await feishuData(context, "/calendar/v4/freebusy/list", {
            method: "POST",
            query: { user_id_type: "open_id" },
            body: { time_min: new Date(start).toISOString(), time_max: new Date(end).toISOString(), user_id: userId },
          });
          return { userId, busy: Array.isArray(data.freebusy_list) ? data.freebusy_list : [] };
        })),
      };
    },
  }),
  subscribe_calendar_events: defineAction({
    description: "Hear a calendar's event changes. They arrive on this app's Feishu Bot connection as `calendar.changed`, in Space hooks on `connection.event`. The user needs at least reader access to the calendar.",
    effect: "write",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:read"],
    heardBy: "feishu_bot",
    input: z.object({ calendar: calendarRef }),
    async run(context, input) {
      const calendarId = await calendarOf(context, input.calendar);
      await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/subscription`, { method: "POST", body: {} });
      return { calendarId, subscribed: true };
    },
  }),
  unsubscribe_calendar_events: defineAction({
    description: "Stop hearing a calendar that subscribe_calendar_events subscribed to.",
    effect: "write",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:read"],
    input: z.object({ calendar: calendarRef }),
    async run(context, input) {
      const calendarId = await calendarOf(context, input.calendar);
      await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/unsubscription`, { method: "POST", body: {} });
      return { calendarId, subscribed: false };
    },
  }),
  create_event: defineAction({
    description: "Create a timed event, optionally inviting people. If inviting fails, the event stays and inviteError says why.",
    effect: "write",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:create", "calendar:calendar.event:update"],
    input: z.object({ calendar: calendarRef, summary: z.string().min(1).max(1000), start: time, end: time, ...eventFields, attendees: attendees.optional(), notify }),
    async run(context, input) {
      timeWindow(input);
      const calendarId = await calendarOf(context, input.calendar);
      const data = await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events`, {
        method: "POST",
        query: { user_id_type: "open_id" },
        body: eventBody(input),
      });
      const event = eventOf(calendarId, (data.event ?? {}) as FeishuEvent);
      if (!event.eventId) throw new ServiceResponseError(502, "Feishu returned no event id", data);
      if (!input.attendees) return { ...event, invited: 0 };
      return { ...event, ...await inviteAfterSave(context, eventPath(calendarId, event.eventId), input.attendees, input.notify) };
    },
  }),
  update_event: defineAction({
    description: "Change an event's fields or invite more people. Fields left out keep their values; start and end go together. If inviting fails after the fields are saved, inviteError says why.",
    effect: "write",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:update"],
    input: z.object({ ...eventRef, summary: z.string().min(1).max(1000).optional(), start: time.optional(), end: time.optional(), ...eventFields, attendees: attendees.optional(), notify }),
    async run(context, input) {
      if ((input.start === undefined) !== (input.end === undefined)) throw invalid("start and end must be given together");
      if (input.start && input.end) timeWindow({ start: input.start, end: input.end });
      else if (input.timezone) throw invalid("timezone needs start and end");
      const body = eventBody(input);
      const patched = Object.values(body).some((value) => value !== undefined);
      if (!patched && !input.attendees) throw invalid("Nothing to update: give at least one field or attendees");
      const calendarId = await calendarOf(context, input.calendar);
      const path = eventPath(calendarId, input.eventId);
      let result: object = { calendarId, eventId: input.eventId };
      if (patched) {
        const data = await feishuData(context, path, { method: "PATCH", query: { user_id_type: "open_id" }, body: { ...body, need_notification: input.notify } });
        result = eventOf(calendarId, (data.event ?? {}) as FeishuEvent);
      }
      if (!input.attendees) return { ...result, invited: 0 };
      if (patched) return { ...result, ...await inviteAfterSave(context, path, input.attendees, input.notify) };
      await invite(context, path, input.attendees, input.notify);
      return { ...result, invited: input.attendees.length };
    },
  }),
  delete_event: defineAction({
    description: "Delete an event.",
    effect: "write",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:delete"],
    input: z.object({ ...eventRef, notify }),
    async run(context, input) {
      const calendarId = await calendarOf(context, input.calendar);
      await feishuData(context, eventPath(calendarId, input.eventId), { method: "DELETE", query: { need_notification: input.notify } });
      return { calendarId, eventId: input.eventId, deleted: true };
    },
  }),
  reply_event: defineAction({
    description: "Accept, decline or tentatively accept an event invitation.",
    effect: "write",
    scopes: ["calendar:calendar:read", "calendar:calendar.event:reply"],
    input: z.object({ ...eventRef, status: z.enum(["accept", "decline", "tentative"]) }),
    async run(context, input) {
      const calendarId = await calendarOf(context, input.calendar);
      await feishuData(context, `${eventPath(calendarId, input.eventId)}/reply`, { method: "POST", body: { rsvp_status: input.status } });
      return { calendarId, eventId: input.eventId, status: input.status };
    },
  }),
};
