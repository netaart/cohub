import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type BoardNodeRenderer, createNodeBoardRenderer } from "../../src/board/export/node/index.js";
import { checkBoardTimeline } from "../../src/board/render/timeline-check.js";
import { boardDocument } from "./fixtures.js";

let renderer: BoardNodeRenderer;
before(async () => { renderer = await createNodeBoardRenderer(); });
after(() => renderer.destroy());

const key = (at: number, value: unknown, ease?: string) => ({ at, value, ...(ease ? { ease } : {}) });
const x = (target: string, keyframes: unknown[], rest = {}) => ({ target, property: "position.x", keyframes, ...rest });
const text = (left: number, y: number, rest = {}) => ({ type: "text", position: { x: left, y }, props: { text: "Hello there", fontSize: 40 }, ...rest });
const shot = { target: "camera", property: "focus", keyframes: [key(0, { x: 0, y: 0, width: 1600, height: 900 })] };

function check(items: Record<string, unknown>, tracks: Record<string, unknown>, others = {}) {
	const document = boardDocument({ items, animations: { main: { duration: 3000, loop: true, tracks: { shot, ...tracks } }, ...others } });
	return checkBoardTimeline(document, "main").findings.map(({ code, item }) => `${code}:${item}`).sort();
}

test("a timeline check reports each fault once", () => {
	assert.deepEqual(check({
		cropped: text(-180, 0),
		fast: text(0, 100),
		handed: text(0, 200),
		open: text(0, 300),
		pale: text(400, 400, { style: { fill: "#ffffff" } }),
		flash: { type: "effect", size: { width: 1600, height: 900 }, props: { kind: "flash", life: 200 } },
	}, {
		fast: x("fast", [key(1000, 0), key(1080, 1200), key(2000, 1200), key(2900, 0)]),
		one: x("handed", [key(0, 0), key(1000, 300)]),
		two: x("handed", [key(2000, 400), key(2500, 0)]),
		open: x("open", [key(0, 0), key(3000, 200)]),
	}, { chapter: { duration: 3000, tracks: { m: x("fast", [key(0, 0), key(500, 100)]) } } }),
	["contrast-low:pale", "flash-rate:flash", "jump:fast", "loop-seam:open", "text-cropped:cropped", "track-takeover:handed"]);
});

test("steps, hard cuts, hidden text and other loops are taken as meant", () => {
	assert.deepEqual(check({
		cut: text(0, 0),
		set: text(0, 100),
		eased: text(0, 200),
		hidden: text(-180, 300, { opacity: 0 }),
		idle: text(0, 400),
	}, {
		cut: x("cut", [key(1000, 0), key(1001, 1200), key(2000, 1200), key(2001, 0)]),
		set: x("set", [key(0, 0), key(1000, 900), key(2000, 0)], { interpolation: "step" }),
		eased: x("eased", [key(0, 0), key(1000, 1200, "steps(2)"), key(2000, 0, "steps(2)")]),
	}, { drift: { duration: 7000, play: "always", tracks: { m: x("idle", [key(0, 0), key(3500, 500), key(7000, 0)]) } } }), []);
});
