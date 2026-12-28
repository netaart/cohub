/** Where the machine's pointer shape lands on the drawn shape, and whether it centers on the hotspot. */
export type PointerShape = {
	path: string;
	centered: boolean;
	evenodd?: boolean;
};

const ARROW =
	"M1.5 1.5 L1.5 16.2 L5.6 12.4 L8.3 18.3 L11 17.1 L8.4 11.3 L14 11.1 Z";
const HAND =
	"M8 2.5 C8 1.4 9.8 1.4 9.8 2.5 L9.8 8 L11 7.6 C12.6 7.2 14 8.2 14.4 9.6 L15.6 13.4 C16.3 15.6 14.8 18 12.4 18 L8.6 18 C6.8 18 5.4 16.9 5 15.2 L4.4 12.8 C4.1 11.6 5.2 10.8 6.2 11.4 L6.8 11.8 L6.8 4.2 C6.8 3.1 8 3.1 8 4.2 Z";
const OPEN_HAND =
	"M6.4 3 C6.4 2 8 2 8 3 V8 L8.8 7.6 C10.4 7.2 11.8 8.1 12.2 9.4 L13.4 13.2 C14.1 15.4 12.6 17.8 10.2 17.8 L7 17.8 C5.4 17.8 4.1 16.7 3.7 15.1 L3.1 12.8 C2.8 11.6 3.9 10.8 4.9 11.4 L5.4 11.7 V5 C5.4 4 6.9 4 6.9 5 Z";

const shapes: Record<string, PointerShape> = {
	default: { path: ARROW, centered: false },
	pointer: { path: HAND, centered: false },
	grab: { path: OPEN_HAND, centered: false },
	grabbing: { path: OPEN_HAND, centered: false },
	text: {
		path: "M7 2 H13 V4 H11.5 V16 H13 V18 H7 V16 H8.5 V4 H7 Z",
		centered: true,
	},
	crosshair: {
		path: "M9 1 H11 V9 H19 V11 H11 V19 H9 V11 H1 V9 H9 Z",
		centered: true,
	},
	move: {
		path: "M10 1 L13 4 H11 V9 H16 V7 L19 10 L16 13 V11 H11 V16 H13 L10 19 L7 16 H9 V11 H4 V13 L1 10 L4 7 V9 H9 V4 H7 Z",
		centered: true,
	},
	wait: {
		path: "M5 2 H15 V5 L11.5 10 L15 15 V18 H5 V15 L8.5 10 L5 5 Z",
		centered: true,
	},
	progress: {
		path: "M5 2 H15 V5 L11.5 10 L15 15 V18 H5 V15 L8.5 10 L5 5 Z",
		centered: true,
	},
	notAllowed: {
		path: "M10 2 A8 8 0 1 0 10 18 A8 8 0 1 0 10 2 Z M10 4.6 A5.4 5.4 0 1 1 10 15.4 A5.4 5.4 0 1 1 10 4.6 Z M5.5 4.4 L15.6 14.5 L14.5 15.6 L4.4 5.5 Z",
		centered: true,
		evenodd: true,
	},
	ewResize: {
		path: "M1 10 L5 6 V9 H15 V6 L19 10 L15 14 V11 H5 V14 Z",
		centered: true,
	},
	nsResize: {
		path: "M10 1 L14 5 H11 V15 H14 L10 19 L6 15 H9 V5 H6 Z",
		centered: true,
	},
	nwseResize: {
		path: "M2 2 L8 3.5 L6.6 4.9 L15.1 13.4 L16.5 12 L18 18 L12 16.5 L13.4 15.1 L4.9 6.6 L3.5 8 Z",
		centered: true,
	},
	neswResize: {
		path: "M18 2 L16.5 8 L15.1 6.6 L6.6 15.1 L8 16.5 L2 18 L3.5 12 L4.9 13.4 L13.4 4.9 L12 3.5 Z",
		centered: true,
	},
	help: { path: ARROW, centered: false },
};

export function pointerShape(shape: string): PointerShape {
	return shapes[shape] ?? shapes.default;
}
