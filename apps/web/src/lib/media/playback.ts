const rates = [0.75, 1, 1.25, 1.5, 2];

export function nextPlaybackRate(rate: number) {
	return rates.find((value) => value > rate) ?? 0.75;
}

export function mediaClock(value: number) {
	const total = Math.floor(value);
	const hours = Math.floor(total / 3600);
	const minutes = String(Math.floor(total / 60) % 60);
	return `${hours ? `${hours}:${minutes.padStart(2, "0")}` : minutes}:${String(total % 60).padStart(2, "0")}`;
}
