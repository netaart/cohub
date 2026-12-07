import assert from "node:assert/strict";
import test from "node:test";
import { CSV_PREVIEW_MAX_ROWS, parseCsv } from "#lib/csv-parse.ts";

const lines = (count: number, prefix = "row") =>
	Array.from({ length: count }, (_, index) => `${prefix},${index}`).join("\n");

test("parses headers and records", () => {
	const cases: Array<[string, string[], string[][]]> = [
		[
			"name,age,city\nAlice,30,NYC\nBob,25,LA\n",
			["name", "age", "city"],
			[
				["Alice", "30", "NYC"],
				["Bob", "25", "LA"],
			],
		],
		['a,b\n"x,y",z\n', ["a", "b"], [["x,y", "z"]]],
		['a\n"he said ""hi"""\n', ["a"], [['he said "hi"']]],
		['a,b\n"line1\nline2",x\n', ["a", "b"], [["line1\nline2", "x"]]],
		[
			"a,b\r\n1,2\r\n3,4\r\n",
			["a", "b"],
			[
				["1", "2"],
				["3", "4"],
			],
		],
		[
			"a,b\r1,2\r3,4\r",
			["a", "b"],
			[
				["1", "2"],
				["3", "4"],
			],
		],
		[
			"a,b\n1,2\n\n\n3,4\n",
			["a", "b"],
			[
				["1", "2"],
				["3", "4"],
			],
		],
		[
			"a,b,c\n1,2\n3,4,5,6\n",
			["a", "b", "c"],
			[
				["1", "2"],
				["3", "4", "5", "6"],
			],
		],
		["a,b,c\n", ["a", "b", "c"], []],
		["", [], []],
	];
	for (const [source, headers, rows] of cases) {
		const result = parseCsv(source);
		assert.deepEqual(result.headers, headers, source);
		assert.deepEqual(result.rows, rows, source);
		assert.equal(result.totalRows, rows.length, source);
		assert.equal(result.truncated, false, source);
	}
});

test("detects tabs, keeps the comma default and honours a valid override", () => {
	const tsv = parseCsv("name\tage\nAlice\t30\n");
	assert.equal(tsv.delimiter, "\t");
	assert.deepEqual(tsv.rows, [["Alice", "30"]]);

	const single = parseCsv("one\ntwo\n");
	assert.equal(single.delimiter, ",");
	assert.deepEqual(single.rows, [["two"]]);

	assert.deepEqual(parseCsv("a;b\n1;2\n", { delimiter: ";" }).rows, [
		["1", "2"],
	]);
	assert.equal(parseCsv(lines(3), { delimiter: "" }).delimiter, ",");
	assert.equal(parseCsv(lines(3), { delimiter: "||" }).delimiter, ",");
});

test("caps data rows and estimates the total of a truncated file", () => {
	const capped = parseCsv(lines(CSV_PREVIEW_MAX_ROWS + 50), { maxRows: 10 });
	assert.equal(capped.rows.length, 10);
	assert.equal(capped.truncated, true);
	assert.ok(capped.totalRows > capped.rows.length);

	const unterminated = parseCsv(lines(550), { maxRows: 500 });
	assert.equal(unterminated.rows.length, 500);
	assert.equal(unterminated.truncated, true);
	assert.equal(unterminated.totalRows, 549);

	const exact = parseCsv(lines(101), { maxRows: 100 });
	assert.equal(exact.rows.length, 100);
	assert.equal(exact.truncated, false);
	assert.equal(exact.totalRows, 100);

	const one = parseCsv("a,b\n1,2\n3,4\n", { maxRows: 1 });
	assert.deepEqual(one.headers, ["a", "b"]);
	assert.deepEqual(one.rows, [["1", "2"]]);
	assert.equal(one.truncated, true);

	const source = lines(30, "r");
	assert.equal(parseCsv(source, { maxRows: 0 }).rows.length, 29);
	assert.equal(parseCsv(source, { maxRows: -5 }).rows.length, 29);
	assert.equal(parseCsv(source, { maxRows: Number.NaN }).rows.length, 29);
	assert.equal(parseCsv(source, { maxRows: 4.9 }).rows.length, 4);
});
