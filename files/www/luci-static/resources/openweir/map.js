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
function shape(tag, attrs) {
	const el = document.createElementNS(svgNS, tag);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
}
// The world, drawn once. draw() puts `center` at the fraction `at` of a width × height box with
// `scale` pixels for each degree of longitude, and marks the places: the marked one glows in its
// tone, the others are grey dots. Each place shows on the copy of the world nearest the centre, so
// the Pacific joins up.
export function worldMap() {
	const svg = shape('svg', { class: 'ow-map-svg', 'aria-hidden': 'true' });
	const g = shape('g', {});
	for (const offset of [-3600, 0, 3600])
		g.append(shape('path', { class: 'ow-map-land', d: land(), transform: `translate(${offset} 0)` }));
	const marks = shape('g', {});
	svg.append(g, marks);
	svg.draw = ({ width, height, center, at = [0.45, 0.49], scale = 7.5, mark, places = [] }) => {
		for (const [k, v] of Object.entries({ width, height, viewBox: `0 0 ${width} ${height}` })) svg.setAttribute(k, v);
		const cx = width * at[0] - center.lon * scale,
			cy = height * at[1] + mercator(center.lat) * scale;
		const point = ({ lon, lat }) => {
			const wrapped = lon + 360 * Math.round((center.lon - lon) / 360);
			return [cx + wrapped * scale, cy - mercator(lat) * scale];
		};
		g.setAttribute('transform', `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${scale / 10})`);
		const dots = [];
		for (const place of places) {
			const [x, y] = point(place);
			if (x < -8 || y < -8 || x > width + 8 || y > height + 8) continue;
			dots.push(shape('circle', { class: 'ow-map-place', cx: x.toFixed(1), cy: y.toFixed(1), r: 4 }));
		}
		if (mark) {
			const [x, y] = point(mark);
			dots.push(
				shape('circle', { class: 'ow-map-halo', 'data-tone': mark.tone, cx: x.toFixed(1), cy: y.toFixed(1), r: 14 }),
				shape('circle', { class: 'ow-map-mark', 'data-tone': mark.tone, cx: x.toFixed(1), cy: y.toFixed(1), r: 5.5 }),
			);
		}
		marks.replaceChildren(...dots);
	};
	return svg;
}
