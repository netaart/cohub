export class CollapsingHead {
	inset = $state(0);
	range = $state(0);
	settling = $state(false);
	#top = $state(0);

	get offset() {
		return Math.min(Math.max(this.#top, 0), this.range);
	}

	get cover() {
		return Math.max(0, this.inset - this.range);
	}

	follow(top: number) {
		this.#top = top;
		this.settling = false;
	}

	settle(top: number) {
		this.#top = top;
		this.settling = true;
	}

	aligned(top: number) {
		return top <= this.range ? this.offset : top;
	}
}
