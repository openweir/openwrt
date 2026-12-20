import { t } from './i18n.js';

let solver;
const failed = () => Error(t('人机验证失败或已过期，请重试'));
const cancelled = () => new DOMException('', 'AbortError');
const decode = (value) => atob(value.replaceAll('-', '+').replaceAll('_', '/'));

async function solve(request, active) {
	const job = await request(!!solver);
	if (!active()) throw cancelled();
	if (job.solver) solver = job.solver;
	const { token, expiresAt, count, bits } = job.challenge;
	const expiry = Date.parse(expiresAt);
	const payload = JSON.parse(decode(token.split('.')[0]));
	const seed = Uint8Array.from(decode(payload.seed), (c) => c.charCodeAt(0));
	if (!solver || seed.length !== 16 || count !== 32 || ![14, 16, 18].includes(bits) || !(expiry > Date.now())) throw failed();
	return new Promise((resolve, reject) => {
		const workerUrl = new URL('./captcha-worker.js', import.meta.url);
		workerUrl.search = new URL(import.meta.url).search;
		const worker = new Worker(workerUrl);
		const until = Math.min(expiry, Date.now() + 120000);
		const stop = () => { clearInterval(watch); worker.terminate(); };
		const watch = setInterval(() => {
			if (!active() || Date.now() >= until) {
				stop();
				reject(active() ? failed() : cancelled());
			}
		}, 250);
		worker.onerror = () => { stop(); reject(failed()); };
		worker.onmessage = ({ data }) => {
			stop();
			if (!active()) reject(cancelled());
			else if (!Array.isArray(data) || data.length !== count || Date.now() >= until) reject(failed());
			else resolve({ answer: { token, nonces: data }, expiry });
		};
		worker.postMessage({ solver, seed, count, bits });
	});
}

// One instance per sign-in form. Replacing the form also cancels pending work.
export function captchaControl(u, policy, scene, request, active) {
	if (!policy?.[scene]) return { controls: [], take: async () => undefined };
	if (!policy.widget) {
		// Work while the user types. Handle rejection even when the form is closed.
		let warming = solve(request, active).catch((error) => ({ error }));
		return {
			controls: [],
			async take() {
				const pending = warming;
				warming = null;
				const result = await pending;
				if (result?.error) throw result.error;
				if (result && result.expiry > Date.now() + 1000) return result.answer;
				return (await solve(request, active)).answer;
			},
		};
	}
	let ready, timer;
	const reset = () => {
		ready = null;
		clearTimeout(timer);
		button.disabled = false;
		button.textContent = t('人机验证');
	};
	const button = u.button(t('人机验证'), async () => {
		reset();
		button.textContent = t('正在验证…');
		try {
			ready = await solve(request, active);
			button.textContent = t('验证已就绪');
			button.disabled = true;
			timer = setTimeout(reset, Math.max(0, ready.expiry - Date.now()));
		} catch (error) {
			reset();
			throw error;
		}
	});
	return {
		controls: [button],
		async take() {
			const result = ready;
			reset();
			if (!result || result.expiry <= Date.now()) {
				button.focus();
				throw Error(t('请先完成人机验证'));
			}
			return result.answer;
		},
	};
}
