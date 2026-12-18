import { world } from './world.js';

const svgNS = 'http://www.w3.org/2000/svg';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
let outline;
function land() {
	if (outline) return outline;
	let d = '', x = 0, y = 0, first = true, value = 0, shift = 0, pending = null, wrap = 0;
	for (const ch of world) {
		if (ch === '.') {
			d += 'Z';
			x = y = wrap = 0;
			first = true;
			continue;
		}
		const bits = alphabet.indexOf(ch);
		value += (bits & 31) * 2 ** shift;
		shift += 5;
		if (bits & 32) continue;
		const step = value % 2 ? -(value + 1) / 2 : value / 2;
		value = shift = 0;
		if (pending === null) {
			pending = step;
			continue;
		}
		if (!first && Math.abs(pending) > 1800) wrap -= Math.sign(pending) * 3600;
		x += pending;
		y += step;
		pending = null;
		d += (first ? 'M' : 'L') + (x + wrap) + ' ' + y;
		first = false;
	}
	return (outline = d);
}
const mercator = (lat) => (Math.log(Math.tan(Math.PI / 4 + (Math.max(-80, Math.min(84, lat)) * Math.PI) / 360)) * 180) / Math.PI;
const latitude = (y) => (Math.atan(Math.sinh((y * Math.PI) / 180)) * 180) / Math.PI;
export function dragged(center, dx, dy, scale) {
	const lon = center.lon - dx / scale;
	return { lon: ((((lon + 180) % 360) + 360) % 360) - 180, lat: Math.max(-55, Math.min(70, latitude(mercator(center.lat) + dy / scale))) };
}
function shape(tag, attrs) {
	const el = document.createElementNS(svgNS, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
}
const sides = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
const covers = (box, dot) => {
	const dx = Math.max(box.left - dot.x, 0, dot.x - box.right), dy = Math.max(box.top - dot.y, 0, dot.y - box.bottom);
	return dx * dx + dy * dy < dot.radius * dot.radius;
};
const meets = (a, b, spacing = 2) =>
	a.left < b.right + spacing && b.left < a.right + spacing && a.top < b.bottom + spacing && b.top < a.bottom + spacing;
export const clear = (box, room, avoid = [], dots = []) =>
	box.left >= room.left && box.right <= room.right && box.top >= room.top && box.bottom <= room.bottom &&
	!avoid.some((other) => meets(box, other)) && !dots.some((dot) => covers(box, dot));
export function placeTags(tags, dots, room, avoid = [], gap = 11) {
	const taken = [...avoid];
	return tags.map((tag) => {
		const own = dots[tag.dot];
		if (!own) return null;
		const others = dots.filter((_, i) => i !== tag.dot);
		for (const [sx, sy] of sides) {
			const corner = sx && sy ? gap * 0.75 : gap;
			const left = sx > 0 ? own.x + corner : sx < 0 ? own.x - corner - tag.width : own.x - tag.width / 2;
			const top = sy > 0 ? own.y + corner : sy < 0 ? own.y - corner - tag.height : own.y - tag.height / 2;
			const box = { left, top, right: left + tag.width, bottom: top + tag.height };
			if (!clear(box, room, taken, others)) continue;
			taken.push(box);
			return box;
		}
		return null;
	});
}
const spanOf = (spots) => {
	const xs = spots.map((s) => s[0]), ys = spots.map((s) => s[1]);
	return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
};
export function framing(places, { width, height }, { scale, floor = 0.5, pad = { x: 64, y: 36 } }) {
	const xs = places.map((p) => ((p.lon % 360) + 360) % 360);
	const sorted = [...xs].sort((a, b) => a - b);
	let gap = sorted[0] + 360 - sorted.at(-1), start = sorted[0];
	for (let i = 1; i < sorted.length; i++) {
		if (sorted[i] - sorted[i - 1] > gap) {
			gap = sorted[i] - sorted[i - 1];
			start = sorted[i];
		}
	}
	const spots = places.map((p, i) => [xs[i] < start ? xs[i] + 360 : xs[i], mercator(p.lat)]);
	const free = { width: width - 2 * pad.x, height: height - 2 * pad.y };
	const ratio = (room, span) => (span > 0 ? room / (span * scale) : Infinity);
	const zoomOf = (box) => Math.min(1, ratio(free.width, box.right - box.left), ratio(free.height, box.bottom - box.top));
	let chosen = spots;
	if (!(zoomOf(spanOf(spots)) >= floor)) {
		const [first] = spots, across = free.width / (scale * floor), down = free.height / (scale * floor);
		chosen = [first];
		for (const a of spots) {
			for (const b of spots) {
				const within = (s) => s[0] >= a[0] && s[0] <= a[0] + across && s[1] >= b[1] && s[1] <= b[1] + down;
				if (!within(first)) continue;
				const inside = spots.filter(within);
				if (inside.length > chosen.length) chosen = inside;
			}
		}
	}
	const box = spanOf(chosen), lon = (box.left + box.right) / 2;
	return {
		center: { lon: ((((lon + 180) % 360) + 360) % 360) - 180, lat: latitude((box.top + box.bottom) / 2) },
		zoom: Math.max(floor, Math.min(1, zoomOf(box))),
	};
}
export function projector({ width, height, center, at, scale }) {
	const cx = width * at[0] - center.lon * scale,
		cy = height * at[1] + mercator(center.lat) * scale;
	const point = ({ lon, lat }) => [cx + (lon + 360 * Math.round((center.lon - lon) / 360)) * scale, cy - mercator(lat) * scale];
	return Object.assign(point, { origin: [cx, cy] });
}
export const inView = ([x, y], width, height) => x >= -8 && y >= -8 && x <= width + 8 && y <= height + 8;
export function worldMap() {
	const svg = shape('svg', { class: 'ow-map-svg', 'aria-hidden': 'true' });
	const g = shape('g', {});
	for (const offset of [-3600, 0, 3600])
		g.append(shape('path', { class: 'ow-map-land', d: land(), transform: `translate(${offset} 0)` }));
	const layer = shape('g', {});
	svg.append(g, layer);
	svg.draw = ({ width, height, center, at = [0.45, 0.49], scale = 7.5, marks = [], places = [], spots = [] }) => {
		for (const [k, v] of Object.entries({ width, height, viewBox: `0 0 ${width} ${height}` })) svg.setAttribute(k, v);
		const point = projector({ width, height, center, at, scale });
		const [cx, cy] = point.origin;
		g.setAttribute('transform', `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${scale / 10})`);
		const dots = [],
			hits = [];
		const put = (place, ...circles) => {
			const [x, y] = point(place);
			if (!inView([x, y], width, height)) return null;
			const pos = { cx: x.toFixed(1), cy: y.toFixed(1) };
			dots.push(...circles.map(([kind, r, tone]) => shape('circle', { class: kind, ...(tone && { 'data-tone': tone }), ...pos, r })));
			hits.push(shape('circle', { class: 'ow-map-hit', 'data-label': place.label, ...pos, r: 10 }));
			return [x, y];
		};
		for (const spot of spots) put(spot, ['ow-map-spot', 2.5]);
		for (const place of places) put(place, ['ow-map-place', 4]);
		const landed = marks.map((mark) => put(mark, ['ow-map-halo', 14, mark.tone], ['ow-map-mark', 5.5, mark.tone]));
		layer.replaceChildren(...dots, ...hits);
		return landed;
	};
	return svg;
}
