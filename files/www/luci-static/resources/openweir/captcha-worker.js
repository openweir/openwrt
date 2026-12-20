// This worker only receives the approved file and public work parameters.
self.onmessage = async ({ data: { solver, seed, count, bits } }) => {
	try {
		const bytes = Uint8Array.from(atob(solver), (c) => c.charCodeAt(0));
		const { instance } = await WebAssembly.instantiate(bytes, {});
		const words = new DataView(seed.buffer);
		const args = [0, 4, 8, 12].map((offset) => words.getUint32(offset));
		const answers = [];
		for (let i = 0; i < count; i++) {
			let answer = -1n;
			for (let from = 0n; answer === -1n && from < 16777216n; from += 65536n)
				answer = instance.exports.search(...args, i, bits, from, from + 65536n);
			if (answer === -1n) throw Error();
			answers.push(answer.toString());
		}
		self.postMessage(answers);
	} catch (_) {
		self.postMessage(null);
	}
};
