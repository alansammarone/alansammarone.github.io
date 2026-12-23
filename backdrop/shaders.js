const COVER = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;

// What both drawings share: the page, the cursor's small mass, and how heavily each ring is inked.
const COMMON = `
const float PI = 3.14159265, TAU = 6.2831853, INNER = ${LIGHT.inner}., OUTER = ${LIGHT.outer}.;
uniform vec2 size, center;
uniform vec4 words;
uniform vec3 mass;
uniform float dpr, unit, tilt, roll, time, rings, reach;

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float ripple(float turn, float cells, float seed) {
  float x = fract(turn) * cells, i = floor(x), f = smoothstep(0., 1., x - i);
  return mix(hash(i + seed), hash(mod(i + 1., cells) + seed), f);
}
float veil(vec2 at, float faint) {
  vec2 away = max(max(words.xy - at, at - words.zw), 0.);
  return mix(faint, 1., smoothstep(0., 90., length(away)));
}
// Above 1 on the side that spins towards us.
float blueshift(float r, float sideways) { return sqrt(1. - 3. / r) / (1. + pow(r, -1.5) * sideways); }

// A stroke that keeps redrawing its ring: sharp at the head, fading behind it. Inner rings lap the outer ones.
float racer(float index, float around) {
  float luck = hash(index + .37), pace = pow(exp(index / rings) / INNER, -1.5);
  float behind = mod(luck * TAU + time * 2.1 * pace - around, TAU);
  return (hash(index + 9.1) > .5 ? 1. : .22) * exp(-behind * 1.15) * smoothstep(0., .05, behind);
}
// Half the width of a ring's line, in CSS pixels.
float halfWidth(float index, float r, float around, float shift) {
  float glow = (1. - sqrt(INNER / r)) * pow(r / 9., -1.6) * pow(shift, 4.);
  glow = pow(clamp(glow * 3.2, 0., 1.6), .42) * smoothstep(OUTER, OUTER * .45, r) * smoothstep(reach, reach * .7, r);
  float ring = exp(index / rings), turn = (around - time * .55 * pow(ring / INNER, -1.5)) / TAU, seed = floor(hash(index) * 997.);
  float wave = fract((around - time * .3 + 1.5 * log(ring / INNER)) / TAU) - .5;
  float streak = .3 + .7 * ripple(turn, 5., seed) * ripple(turn, 17., seed + 31.) + .8 * exp(-wave * wave * 42.) + 1.9 * racer(index, around);
  return 1.24 * glow * streak;
}`;

const HOLE = `#version 300 es
precision highp float;
uniform sampler2D light;
uniform float presence;
uniform vec3 quiet, accent;
out vec4 color;
${COMMON}
const float PITCH = 4.;

float inverseRadius(float b, float swept) {
  vec2 p = vec2(sqrt(b / ${LIGHT.farthest}.) * ${LIGHT.impacts - 1}., swept / TAU * ${LIGHT.angles - 1}.);
  p.x = min(p.x, ${LIGHT.impacts - 2}.);
  ivec2 i = ivec2(p); vec2 f = p - vec2(i);
  float low = mix(texelFetch(light, i, 0).r, texelFetch(light, i + ivec2(1, 0), 0).r, f.x);
  float high = mix(texelFetch(light, i + ivec2(0, 1), 0).r, texelFetch(light, i + ivec2(1, 1), 0).r, f.x);
  return mix(low, high, f.y) / b;
}
// x: ink coverage, y: how blue-shifted
vec2 engrave(float u, float around, float sideways) {
  float r = 1. / clamp(u, .001, .5), s = rings * log(r);
  // The lines have saddle points beside the hole, where the slope alone would swell them into blobs.
  float slope = max(fwidth(s) * dpr, .66 * rings / (r * unit));
  if (u <= 0. || r < INNER || r > OUTER) return vec2(0);
  float shift = blueshift(r, sideways);
  // Where rings crowd, keep every second, fourth, eighth one.
  float level = max(log2(max(slope * PITCH, 1e-6)), 0.), whole = ceil(level), gap = exp2(whole);
  float n = floor(s / gap + .5), index = n * gap, far = abs(s - index) / slope;
  float fresh = mod(n, 2.) < .5 ? 1. : smoothstep(0., .6, whole - level);
  float wide = min(halfWidth(index, r, around, shift), .3 * max(PITCH, 1. / slope)) * fresh * smoothstep(2.2, .5, slope);
  return vec2(clamp((wide - far) * dpr + .5, 0., 1.) * smoothstep(0., .5, wide * dpr), smoothstep(.95, 1.35, shift));
}
void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y * dpr - gl_FragCoord.y) / dpr;
  // Lens equation of a point mass: light seen at distance d from it left from d - E^2/d.
  vec2 off = at - mass.xy; float d = max(length(off), .001);
  vec2 from = at - off * mass.z * mass.z / (d * d);
  float open = smoothstep(mass.z * .95, mass.z * 1.5 + .001, d);
  vec2 p = (from - center) * vec2(1, -1) / unit;
  p = mat2(cos(roll), -sin(roll), sin(roll), cos(roll)) * p;
  float b = max(length(p), .05); vec2 e = p / b;
  float swept = atan(cos(tilt), -e.y * sin(tilt));
  float around = atan(sin(swept) * e.x, cos(swept) * sin(tilt) - sin(swept) * e.y * cos(tilt));
  float sideways = b * e.x * sin(tilt);
  vec2 near = engrave(inverseRadius(b, swept), around, sideways);
  vec2 back = engrave(inverseRadius(b, swept + PI), around + PI, sideways);
  float ink = near.x + back.x * (1. - near.x), blue = near.x > 0. ? near.y : back.y;
  // Light that circled the hole more than once piles up in one thin ring at b = 3 sqrt(3).
  float beamed = clamp(1. / (1. + .19 * sideways), 0., 3.);
  float ring = clamp((.75 * min(beamed, 1.3) - abs(b - 5.196) * unit) * dpr + .5, 0., 1.) * min(1., .55 * beamed) * smoothstep(6., 9., reach);
  if (ring > ink) { ink = ring; blue = smoothstep(1.1, 2., beamed); }
  ink *= veil(at, .35) * open * presence;
  color = vec4(mix(quiet, accent, blue) * ink, ink);
}`;

// Threads that lie along the rings at morph 0 and along the branched flow at morph 1. From top to bottom they are the
// far half of each ring arching over the hole, its second image, the near half, and the far half seen from below.
const THREADS = `#version 300 es
precision highp float;
in vec2 flow;
uniform sampler2D inverse;
uniform float morph, weight;
uniform int steps, strands, count;
out vec2 share;
${COMMON}
float impact(float r, float swept) {
  vec2 p = vec2(clamp(log(r / INNER) / log(OUTER / INNER), 0., 1.) * ${LIGHT.radii - 1}., swept / TAU * ${LIGHT.angles - 1}.);
  p.x = min(p.x, ${LIGHT.radii - 1}. - .001);
  ivec2 i = ivec2(p); vec2 f = p - vec2(i);
  return mix(mix(texelFetch(inverse, i, 0).r, texelFetch(inverse, i + ivec2(1, 0), 0).r, f.x),
             mix(texelFetch(inverse, i + ivec2(0, 1), 0).r, texelFetch(inverse, i + ivec2(1, 1), 0).r, f.x), f.y);
}
// Where a point of the disk appears, before the picture is rolled.
vec2 seen(float r, float around, bool second) {
  float c = cos(around) * sin(tilt), swept = acos(c);
  vec2 e = vec2(sin(around), -cos(around) * cos(tilt)) / max(sqrt(1. - c * c), 1e-4);
  return impact(r, second ? TAU - swept : swept) * (second ? -e : e);
}
void main() {
  int ray = gl_VertexID / steps, curve = ray / strands, family = curve / count, place = curve % count;
  float along = float(gl_VertexID % steps) / float(steps - 1), lane = (float(ray) + .5) / float(4 * count * strands);
  bool second = family == 1 || family == 3, far = family == 0 || family == 3;
  if (family == 0) place = count - 1 - place;
  float index = ceil(rings * log(INNER)) + float(place), r = min(exp(index / rings), OUTER);
  float side = second ? -1. : 1., around = far ? PI - side * (.5 - along) * PI : side * (.5 - along) * PI;

  vec2 p = seen(r, around, second);
  float gap = length(seen(r * exp(1. / rings), around, second) - p) * unit;
  float shift = blueshift(r, p.x * sin(tilt)), wide = min(halfWidth(index, r, around, shift), .3 * max(4., gap)) * min(1., gap / 4.);
  float strand = (float(ray % strands) + .5) / float(strands) - .5;
  p = seen(clamp(r * exp(strand * 2. * wide / max(gap, .5) / rings), INNER, OUTER), around, second);
  p = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * p;
  vec2 ring = center + p * vec2(1, -1) * unit;

  float free = clamp(morph * 1.75 - .6 * along - .15 * hash(float(curve)), 0., 1.);
  free = free * free * (3. - 2. * free);
  vec2 spot = mix(ring, flow, free);
  vec2 off = spot - mass.xy; float d = max(length(off), .001);
  spot = mass.xy + off / d * .5 * (d + sqrt(d * d + 4. * mass.z * mass.z));
  gl_Position = vec4(spot / size * vec2(2, -2) + vec2(-1, 1), 0, 1);

  float pulse = fract(hash(float(curve) + .7) + time * .09 * (.7 + .6 * hash(float(curve) + 4.))) * 1.5 - along;
  float run = hash(float(curve) + 2.) > .72 && pulse > 0. ? exp(-pulse * 9.) * smoothstep(0., .01, pulse) : 0.;
  float silk = weight * pow(cos((lane * 2. - 1.) * 1.5708), 1.2) * 1.6 * smoothstep(0., .16, along) * (1. + 3. * run);
  // Rings are cut into halves to come loose, so hide the cut ends while they travel.
  float cut = mix(1., smoothstep(0., .3, along) * smoothstep(1., .6, along), smoothstep(0., .25, free) * (1. - smoothstep(.75, 1., free)));
  silk *= cut;
  float ink = wide * dpr * 6. / float(strands) * cut;
  share = vec2(mix(ink, silk, free), mix(ink * smoothstep(.95, 1.35, shift), silk * run, free));
}`;

const DEPOSIT = `#version 300 es
precision highp float;
in vec2 share; out vec4 color;
void main() { color = vec4(share, 0, 1); }`;

const DEVELOP = `#version 300 es
precision highp float;
uniform sampler2D density;
uniform float presence, morph, low;
uniform vec3 quiet, accent;
out vec4 color;
${COMMON}
void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y * dpr - gl_FragCoord.y) / dpr, d = texelFetch(density, ivec2(gl_FragCoord.xy), 0).rg;
  float ink = (1. - exp(-pow(d.r, 1.6) * .42)) * veil(at, mix(.35, .42, morph)) * presence * mix(1., 1. - smoothstep(low, low + 90., at.y), morph);
  float blue = max(d.g / max(d.r, 1e-4), smoothstep(1.2, 5., d.r) * morph);
  color = vec4(mix(quiet, accent, min(blue, 1.)) * ink, ink);
}`;
