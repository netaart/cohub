import * as z from "zod";
import { defineAction } from "../connector.js";
import { api, id, invalid, page, scope } from "./api.js";

const shared = [scope("calendar.calendarlist.readonly"), scope("calendar.events.freebusy")];
const read = [scope("calendar.events.readonly"), ...shared];
const write = [scope("calendar.events"), ...shared];
export { read as calendarRead };
const calendarId = z.string().regex(/^[\w@+%#-][\w.@+%#-]*$/).default("primary");
const events = (calendar: string) => `calendar/v3/calendars/${encodeURIComponent(calendar)}/events`;
const event = { calendarId, eventId: id };
const existing = { ...event, etag: z.string().regex(/^"[^"\r\n]+"$/) };
const instant = z.iso.datetime({ offset: true });
const when = z.union([z.object({ date: z.iso.date() }), z.object({ dateTime: instant, timeZone: z.string().optional() })]);
const details = z.object({
  summary: z.string().min(1), description: z.string().optional(), location: z.string().optional(),
  start: when, end: when.describe("Exclusive end; use date for all-day events or RFC3339 dateTime with offset"),
});
const fields = "id,etag,summary,start,end,location,htmlLink,hangoutLink,status,recurringEventId";
const time = (value: z.infer<typeof when>) => Date.parse("date" in value ? value.date : value.dateTime);

function checkInterval(start?: z.infer<typeof when>, end?: z.infer<typeof when>) {
  if (!start && !end) return;
  if (!start || !end || ("date" in start) !== ("date" in end) || time(start) >= time(end)) {
    throw invalid("Provide matching start and end dates or timestamps with end after start");
  }
}

export const calendarActions = {
  list_calendars: defineAction({
    description: "List Google calendars with access roles and time zones.", effect: "read", scopes: read, input: z.object(page),
    run: (ctx, { pageSize, pageToken }) => api(ctx, "calendar/v3/users/me/calendarList", { query: { maxResults: pageSize, pageToken, fields: "nextPageToken,items(id,summary,primary,timeZone,accessRole)" } }),
  }),
  list_events: defineAction({
    description: "Search upcoming events, expanding recurrences. Pass the returned timeMin with nextPageToken as pageToken.",
    effect: "read", scopes: read, input: z.object({ calendarId, timeMin: instant.optional(), timeMax: instant.optional(), query: z.string().optional(), ...page }),
    async run(ctx, input) {
      if (input.pageToken && !input.timeMin) throw invalid("Reuse timeMin from the first page");
      const timeMin = input.timeMin ?? new Date().toISOString();
      const result = await api<Record<string, unknown>>(ctx, events(input.calendarId), { query: {
        timeMin, timeMax: input.timeMax, q: input.query, singleEvents: true, orderBy: "startTime",
        maxResults: input.pageSize, pageToken: input.pageToken, fields: `nextPageToken,timeZone,items(${fields})`,
      } });
      return { ...result, timeMin };
    },
  }),
  get_event: defineAction({
    description: "Get a calendar event including guests, details and etag.", effect: "read", scopes: read, input: z.object(event),
    run: (ctx, input) => api(ctx, `${events(input.calendarId)}/${input.eventId}`),
  }),
  query_freebusy: defineAction({
    description: "Get busy intervals for up to 50 calendars.", effect: "read", scopes: read,
    input: z.object({ calendarIds: z.array(calendarId).min(1).max(50).default(["primary"]), timeMin: instant, timeMax: instant }),
    run: (ctx, { calendarIds, ...interval }) => api(ctx, "calendar/v3/freeBusy", { body: { ...interval, items: calendarIds.map((id) => ({ id })) } }),
  }),
  create_event: defineAction({
    description: "Create a timed or all-day event. Providing guest emails sends invitations.", effect: "write", scopes: write,
    input: details.extend({ calendarId, guests: z.array(z.email()).max(100).optional() }),
    run(ctx, { calendarId, guests, ...body }) {
      checkInterval(body.start, body.end);
      return api(ctx, events(calendarId), { query: { fields, sendUpdates: guests?.length ? "all" : undefined }, body: { ...body, attendees: guests?.map((email) => ({ email })) } });
    },
  }),
  cancel_event: defineAction({
    description: "Cancel an event and notify guests. Use an instance ID for a single occurrence, not the recurring series ID.",
    effect: "write", scopes: write, input: z.object(existing),
    async run(ctx, { calendarId, eventId, etag }) {
      await api(ctx, `${events(calendarId)}/${eventId}`, { method: "DELETE", headers: { "If-Match": etag }, query: { sendUpdates: "all" } });
      return { eventId, cancelled: true };
    },
  }),
  update_event: defineAction({
    description: "Patch an event using its current etag. Supply both start and end to reschedule. Guests are notified.", effect: "write", scopes: write,
    input: details.partial().extend(existing),
    run(ctx, { calendarId, eventId, etag, ...body }) {
      if (!Object.keys(body).length) throw invalid("Specify at least one event change");
      checkInterval(body.start, body.end);
      return api(ctx, `${events(calendarId)}/${eventId}`, { method: "PATCH", headers: { "If-Match": etag }, query: { fields, sendUpdates: "all" }, body });
    },
  }),
};
