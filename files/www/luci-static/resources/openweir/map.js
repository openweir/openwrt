import { world } from './world.js';

const svgNS = 'http://www.w3.org/2000/svg';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
let outline;
function land() {
	if (outline) return outline;
	// A ring cut at the antimeridian jumps a whole world between two points; it continues past the
	// edge instead, into the copy of the world drawn beside this one.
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
// The centre a drag of dx × dy pixels leaves, at `scale` pixels a degree: the map follows the pointer,
// round the world sideways and no further than the land up and down.
export function dragged(center, dx, dy, scale) {
	const lon = center.lon - dx / scale;
	return { lon: ((((lon + 180) % 360) + 360) % 360) - 180, lat: Math.max(-55, Math.min(70, latitude(mercator(center.lat) + dy / scale))) };
}
function shape(tag, attrs) {
	const el = document.createElementNS(svgNS, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
}
// The world, drawn once. draw() puts `center` at the fraction `at` of a width × height box with
// `scale` pixels for each degree of longitude, and marks the places: the marked one glows in its
// tone, the others are grey dots, and the spots are fainter ones. Each place shows on the copy of the
// world nearest the centre, so the Pacific joins up, with a wider ring around it that names it on
// hover.
export function worldMap() {
	const svg = shape('svg', { class: 'ow-map-svg', 'aria-hidden': 'true' });
	const g = shape('g', {});
	for (const offset of [-3600, 0, 3600])
		g.append(shape('path', { class: 'ow-map-land', d: land(), transform: `translate(${offset} 0)` }));
	const marks = shape('g', {});
	svg.append(g, marks);
	svg.draw = ({ width, height, center, at = [0.45, 0.49], scale = 7.5, mark, places = [], spots = [] }) => {
		for (const [k, v] of Object.entries({ width, height, viewBox: `0 0 ${width} ${height}` })) svg.setAttribute(k, v);
		const cx = width * at[0] - center.lon * scale,
			cy = height * at[1] + mercator(center.lat) * scale;
		const point = ({ lon, lat }) => {
			const wrapped = lon + 360 * Math.round((center.lon - lon) / 360);
			return [cx + wrapped * scale, cy - mercator(lat) * scale];
		};
		g.setAttribute('transform', `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${scale / 10})`);
		const dots = [],
			hits = [];
		const put = (place, ...circles) => {
			const [x, y] = point(place);
			if (x < -8 || y < -8 || x > width + 8 || y > height + 8) return;
			const pos = { cx: x.toFixed(1), cy: y.toFixed(1) };
			dots.push(...circles.map(([kind, r, tone]) => shape('circle', { class: kind, ...(tone && { 'data-tone': tone }), ...pos, r })));
			hits.push(shape('circle', { class: 'ow-map-hit', 'data-label': place.label, ...pos, r: 10 }));
		};
		for (const spot of spots) put(spot, ['ow-map-spot', 2.5]);
		for (const place of places) put(place, ['ow-map-place', 4]);
		if (mark) put(mark, ['ow-map-halo', 14, mark.tone], ['ow-map-mark', 5.5, mark.tone]);
		marks.replaceChildren(...dots, ...hits);
	};
	return svg;
}
