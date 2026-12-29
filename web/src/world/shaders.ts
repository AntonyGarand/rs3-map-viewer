// How the world is drawn. The light, the colours, the water and the sky follow
// the shaders of RuneScape Cache Studio (MIT licence, Copyright (c) 2026
// RuneScape Cache Studio contributors), changed to draw many materials at once.
//
// Everything is in game units (512 for a tile) and relative to the eye, because
// places far from the corner of the map are too large for exact numbers.
// x is east, y is up, z is north.

/** Places of the inputs, for all programs that draw meshes. */
export const INPUTS: readonly string[] = [
  "pos",
  "material",
  "normal",
  "colour",
  "uv",
  "m0",
  "m1",
  "m2",
  "bones",
  "share",
];

// SKINNED: one character that bends with its bones. MANY as well: copies that
// all bend the same way. Without them: copies of something stiff.
const PLACE = `
in vec3 pos; in float material; in vec4 normal; in vec4 colour; in vec2 uv;
in vec4 m0, m1, m2;
uniform vec4 grid; uniform vec3 uvGrid; uniform vec3 rel;
#ifdef SKINNED
in vec4 bones; in vec4 share;
uniform highp sampler2D skeleton; uniform vec3 frames, size; uniform vec2 turn;
// Bones are rows; every picture of the animation has three columns.
vec4 row(int bone, int n) {
  return mix(texelFetch(skeleton, ivec2(int(frames.x) * 3 + n, bone), 0),
             texelFetch(skeleton, ivec2(int(frames.y) * 3 + n, bone), 0), frames.z);
}
#endif
void place(out vec3 q, out vec3 n) {
  vec4 p = vec4(pos * grid.w + grid.xyz, 1.0);
#ifdef SKINNED
  if (frames.x >= 0.0) {
    vec4 a = vec4(0.0), b = vec4(0.0), c = vec4(0.0);
    for (int i = 0; i < 4; i++) if (share[i] > 0.0) {
      int bone = int(bones[i] + 0.5);
      a += row(bone, 0) * share[i]; b += row(bone, 1) * share[i]; c += row(bone, 2) * share[i];
    }
    p = vec4(dot(a, p), dot(b, p), dot(c, p), 1.0);
    n = vec3(dot(a.xyz, normal.xyz), dot(b.xyz, normal.xyz), dot(c.xyz, normal.xyz));
  } else {
    p.xyz *= size;
    n = normal.xyz;
  }
#else
  n = normal.xyz;
#endif
#if defined(SKINNED) && !defined(MANY)
  q = vec3(turn.y * p.x + turn.x * p.z, p.y, -turn.x * p.x + turn.y * p.z) + rel;
  n = vec3(turn.y * n.x + turn.x * n.z, n.y, -turn.x * n.x + turn.y * n.z);
#else
  q = vec3(dot(m0, p), dot(m1, p), dot(m2, p)) + rel;
  n = vec3(dot(m0.xyz, n), dot(m1.xyz, n), dot(m2.xyz, n));
#endif
}`;

const VIEW = `
uniform vec3 ahead, right, up; uniform vec2 lens, range;
vec4 view(vec3 q) {
  float z = dot(q, ahead);
  return vec4(dot(q, right) * lens.x, dot(q, up) * lens.y,
    (z * (range.y + range.x) - 2.0 * range.x * range.y) / (range.y - range.x), z);
}`;

// Each file has a small table of its materials: the layer of the texture (-1
// for none; -2 and less while it is on its way: -2 - its mean colour), how much the colours of the model count,
// where it is cut out, and flags: 1 glows, 2 see-through.
const MATERIAL = `
uniform highp sampler2D materials;
vec4 look(float n) { return n > 65534.0 ? vec4(-1.0, 1.0, -1.0, 0.0) : texelFetch(materials, ivec2(int(n + 0.5), 0), 0); }`;

export const WORLD_VERTEX = `${PLACE}${VIEW}${MATERIAL}
uniform vec4 s0, s1, s2;
out vec2 at; out vec4 tint; out vec3 side; out vec3 spot; out vec3 shadow; flat out float ground; flat out vec4 kindOf; flat out float copy;
void main() {
  vec3 q, n;
  place(q, n);
  spot = q; side = n; copy = float(gl_InstanceID);
  gl_Position = view(q);
  vec4 w = vec4(q, 1.0);
  shadow = vec3(dot(s0, w), dot(s1, w), dot(s2, w));
  at = uv * uvGrid.z + uvGrid.xy; tint = colour; ground = normal.w;
  kindOf = look(material);
}`;

export const WORLD_PIXEL = `
in vec2 at; in vec4 tint; in vec3 side; in vec3 spot; in vec3 shadow; flat in float ground; flat in vec4 kindOf;
uniform highp sampler2DArray textures; uniform highp sampler2DShadow dark;
// 0 solid, 1 fading, 2 glass, 3 water, 4 light
uniform float kind, seconds, shaded, texel;
uniform vec3 sun, around, way, fog; uniform vec2 reach;
out vec4 result;
float lit() {
  if (shaded < 0.5 || abs(shadow.z) > 0.999) return 1.0;
  float near = 1.0 - clamp((max(abs(shadow.x), abs(shadow.y)) - 0.85) / 0.13, 0.0, 1.0);
  if (near <= 0.0) return 1.0;
  vec3 p = shadow * 0.5 + 0.5;
  float s = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) s += texture(dark, vec3(p.xy + vec2(x, y) * texel, p.z - 0.0006));
  return mix(1.0, s / 9.0, near);
}
void main() {
  bool solid = kind < 0.5, water = kind > 2.5 && kind < 3.5, glass = kind > 1.5 && !water;
  bool glows = mod(kindOf.w, 2.0) > 0.5, through = kindOf.w > 1.5;
  float cutoff = solid ? kindOf.z : -1.0;
  // Sheets that face straight down have no back: they only make a place clickable.
  if (solid && cutoff < 0.0 && ground < 0.25 && spot.y < 0.0 && normalize(side + vec3(0.0, 1e-5, 0.0)).y < -0.99) discard;
  vec4 c = tint;
  vec2 q = at;
  vec3 flatN = cross(dFdx(spot), dFdy(spot));
  if (water) q += vec2(sin(seconds * 0.6 + at.y * 5.0), cos(seconds * 0.5 + at.x * 5.0)) * 0.03 + seconds * 0.01;
  vec4 t = texture(textures, vec3(q, max(kindOf.x, 0.0)));
  float edge = fwidth(t.a);
  if (kindOf.x > -0.5) {
    c.rgb = mix(vec3(1.0), c.rgb, kindOf.y) * t.rgb;
    if (cutoff >= 0.0) {
      c.a = clamp((t.a - cutoff) / max(edge, 0.001) + 0.5, 0.0, 1.0);
      if (c.a <= 0.0) discard;
    }
    if (through && glass) c.a *= t.a;
  } else if (kindOf.x < -1.5) {
    if (cutoff >= 0.0 || glass) discard;
    vec3 mean = mod(floor((-2.0 - kindOf.x) / vec3(16384.0, 128.0, 1.0)), 128.0) / 127.0;
    c.rgb = mix(vec3(1.0), c.rgb, kindOf.y) * mean;
  }
  if (solid && cutoff < 0.0) c.a = 1.0;
  if (c.a < 0.004) discard;
  vec3 n = normalize(side + vec3(0.0, 1e-5, 0.0));
  if (dot(flatN, spot) > 0.0) flatN = -flatN;
  bool grass = ground > 0.25 && ground < 0.75;
  if (dot(n, flatN) < 0.0 && !water && !grass) n = -n;
  float d = max(dot(n, -way), 0.0);
  // Leaves let part of the light through and shade each other.
  if (cutoff >= 0.0) d = 0.12 + d * 0.5;
  else if (through && glass) d = 0.3 + d * 0.5;
  // Older things say how bright they are in the shade.
  float shade = pow(1.0 + max(-ground, 0.0) * 127.0 / 64.0, 2.2 * (kindOf.x > -0.5 ? kindOf.y : 0.0));
  vec3 light = (vec3(0.5) + around) * shade * (0.85 + 0.25 * n.y) + sun * 2.3 * d * (d > 0.0 ? lit() : 0.0);
  vec3 col = pow(clamp(c.rgb, 0.0, 1.0), vec3(2.2)) * light;
  col = col * (1.0 + col / 6.0) / (1.0 + col * 0.8);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  // The game shows ground, walls and wood in richer colours than their textures have.
  if (ground > 0.25 || cutoff < 0.0 && solid) {
    float grey = dot(col, vec3(0.3, 0.59, 0.11));
    vec3 rich = pow(clamp(mix(vec3(grey), col, 1.3), 0.0, 1.0), vec3(1.0, 1.08, 1.16));
    rich *= mix(grey / max(dot(rich, vec3(0.3, 0.59, 0.11)), 0.001), 1.0, smoothstep(0.08, 0.3, grey));
    col = clamp(rich, 0.0, 1.0);
  }
  if (glows && !water) {
    col = pow(c.rgb, vec3(1.6)) * 3.0;
    float over = max(max(col.r, col.g), col.b) - 1.0;
    col = mix(min(col, 1.0), vec3(1.0), clamp(over * 0.25, 0.0, 0.35));
  }
  float far = length(spot);
  if (water) {
    // Shows more of the sky the flatter one looks at it.
    float f = pow(1.0 - clamp(-spot.y / far, 0.0, 1.0), 3.0);
    col = mix(col, fog, 0.15 + 0.5 * f);
    c.a = tint.a * (0.75 + 0.25 * f);
  }
  float k = smoothstep(reach.x, reach.y, far);
  result = kind > 3.5 ? vec4(col, c.a * (1.0 - k)) : vec4(mix(col, fog, k), c.a);
}`;

export const SHADOW_VERTEX = `${PLACE}${MATERIAL}
uniform vec4 s0, s1, s2;
out vec2 at; flat out vec4 kindOf;
void main() {
  vec3 q, n;
  place(q, n);
  vec4 w = vec4(q, 1.0);
  gl_Position = vec4(dot(s0, w), dot(s1, w), dot(s2, w), 1.0);
  at = uv * uvGrid.z + uvGrid.xy; kindOf = look(material);
}`;
export const SHADOW_PIXEL = `
in vec2 at; flat in vec4 kindOf; uniform highp sampler2DArray textures;
void main() {
  if (kindOf.z >= 0.0 && (kindOf.x < -0.5 || texture(textures, vec3(at, kindOf.x)).a < kindOf.z)) discard;
}`;

/** For finding out what is under the mouse: its number, and where it was hit. */
export const PICK_PIXEL = `
in vec2 at; in vec3 spot; flat in vec4 kindOf; flat in float copy;
uniform highp sampler2DArray textures; uniform float first; out vec4 result;
void main() {
  if (kindOf.z >= 0.0 && (kindOf.x < -0.5 || texture(textures, vec3(at, kindOf.x)).a < kindOf.z)) discard;
  result = vec4(first + copy, spot);
}`;

const WHOLE = `
out vec2 at;
void main() {
  at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  gl_Position = vec4(at * 2.0 - 1.0, 1.0, 1.0);
}`;
export const SKY_VERTEX = WHOLE;
export const SKY_PIXEL = `
in vec2 at;
uniform highp samplerCube sky; uniform float has; uniform vec3 ahead, right, up, fog; uniform vec2 lens;
out vec4 result;
void main() {
  vec2 p = at * 2.0 - 1.0;
  vec3 d = normalize(ahead + right * p.x / lens.x + up * p.y / lens.y);
  // Without a sky of its own: deeper above, and black stays black.
  vec3 c = fog * mix(vec3(1.0), vec3(0.55, 0.72, 0.95), smoothstep(0.0, 0.6, d.y));
  // Far away things and the sky meet in the haze.
  if (has > 0.5) c = mix(fog, texture(sky, d).rgb, smoothstep(-0.02, 0.16, d.y));
  result = vec4(c, 1.0);
}`;

/** Lines and marks on the ground, and the plain floor of instances. */
export const PAINT_VERTEX = `
in vec3 pos; in vec4 colour;
${VIEW}
uniform vec3 rel; out vec4 tint; out vec3 spot; out vec2 tile;
void main() { spot = pos + rel; tint = colour; tile = pos.xz / 512.0; gl_Position = view(spot); }`;
export const PAINT_PIXEL = `
in vec4 tint; in vec3 spot; in vec2 tile;
uniform vec3 fog; uniform vec2 reach; uniform float tiles; out vec4 result;
void main() {
  vec3 c = tint.rgb;
  if (tiles > 0.5) {
    vec2 d = abs(fract(tile + 0.5) - 0.5) / max(fwidth(tile), vec2(1e-4));
    c = mix(c * 1.35, c, clamp(min(d.x, d.y), 0.0, 1.0));
  }
  result = vec4(mix(c, fog, smoothstep(reach.x, reach.y, length(spot))), tint.a);
}`;
