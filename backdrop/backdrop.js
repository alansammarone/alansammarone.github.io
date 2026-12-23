// The black hole and the branched flow are the same threads, wound into rings or let loose.
const STEPS = 220, STRANDS = 5, CELL = 12, FULL_MASS = 30;
const SECONDS = { hole: 9, flow: 8, morph: 4 };

function compile(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "flow");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const setters = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(program, i), at = gl.getUniformLocation(program, name);
    setters[name] = {
      [gl.FLOAT]: (v) => gl.uniform1f(at, v), [gl.INT]: (v) => gl.uniform1i(at, v), [gl.SAMPLER_2D]: (v) => gl.uniform1i(at, v),
      [gl.FLOAT_VEC2]: (v) => gl.uniform2fv(at, v), [gl.FLOAT_VEC3]: (v) => gl.uniform3fv(at, v), [gl.FLOAT_VEC4]: (v) => gl.uniform4fv(at, v),
    }[type];
  }
  return (values) => {
    gl.useProgram(program);
    for (const [name, set] of Object.entries(setters)) set(values[name]);
  };
}

function floatTexture(gl, unit, format, layout, type, width, height, data) {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, layout, type, data);
  for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
  return texture;
}

// Vertical push of a smooth random landscape, sampled on a grid.
function randomForce(columns, rows, reach) {
  const waves = Array.from({ length: 60 }, () => {
    const angle = Math.random() * 2 * Math.PI, k = Math.sqrt(-2 * Math.log(1 - Math.random())) / reach;
    return [k * Math.cos(angle), k * Math.sin(angle), Math.random() * 2 * Math.PI];
  });
  const force = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
    let sum = 0;
    for (const [kx, ky, phase] of waves) sum += ky * Math.sin(kx * i * CELL + ky * j * CELL + phase);
    force[j * columns + i] = sum * Math.sqrt(2 / waves.length);
  }
  return force;
}

// Branched flow: parallel rays cross the landscape from right to left and gather into branches.
function createFlow(width, rays, top, bottom) {
  const above = 240, columns = Math.ceil(width / CELL) + 4, rows = Math.ceil((bottom + 2 * above) / CELL) + 2;
  const reach = 40 * Math.min(1, Math.max(0.45, width / 1100));
  const first = randomForce(columns, rows, reach), second = randomForce(columns, rows, reach);
  const force = new Float32Array(first.length), spots = new Float32Array(rays * STEPS * 2), step = (width + 20) / (STEPS - 1);
  return (time) => {
    const a = Math.cos(time * 0.08), b = Math.sin(time * 0.08);
    for (let i = 0; i < force.length; i++) force[i] = a * first[i] + b * second[i];
    for (let n = 0, k = 0; n < rays; n++) {
      let y = top + ((n + 0.5) / rays) * (bottom - top), slope = 0;
      for (let s = 0; s < STEPS; s++) {
        const x = s * step - 10;
        spots[k++] = width - x;
        spots[k++] = y;
        const gx = Math.max(0, x / CELL), gy = Math.min(rows - 2, Math.max(0, (y + above) / CELL));
        const i = gx | 0, j = gy | 0, fx = gx - i, fy = gy - j, o = j * columns + i;
        const push = (force[o] * (1 - fx) + force[o + 1] * fx) * (1 - fy) + (force[o + columns] * (1 - fx) + force[o + columns + 1] * fx) * fy;
        // Soft walls keep the rays in their band.
        const outside = Math.max(0, y - bottom) + Math.min(0, y - top);
        slope += (push * 0.062 - outside * 0.00002) * step;
        y += slope * step;
      }
    }
    return spots;
  };
}

// Null where the browser cannot draw into 16-bit float textures.
function openCanvas(canvas) {
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false });
  const capable = ["EXT_color_buffer_float", "EXT_color_buffer_half_float"].map((name) => gl?.getExtension(name)).some(Boolean);
  return capable ? gl : null;
}

function createBackdrop(gl) {
  const { canvas } = gl;
  const hole = compile(gl, COVER, HOLE), threads = compile(gl, THREADS, DEPOSIT), develop = compile(gl, COVER, DEVELOP);
  const light = traceLight(LIGHT);
  floatTexture(gl, 0, gl.R32F, gl.RED, gl.FLOAT, LIGHT.impacts, LIGHT.angles, light);
  floatTexture(gl, 1, gl.R32F, gl.RED, gl.FLOAT, LIGHT.radii, LIGHT.angles, invertLight(light, LIGHT));
  const spots = gl.createBuffer(), order = gl.createBuffer(), drawn = gl.createFramebuffer(), smooth = gl.createFramebuffer(), samples = gl.createRenderbuffer();
  const finest = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RG16F, gl.SAMPLES)?.[0] ?? 0);
  let film, flow, rays, count, key, updated = -1;

  const fit = ({ width, height, rings, low }) => {
    count = Math.floor(rings * Math.log(LIGHT.outer / LIGHT.inner));
    rays = 4 * count * STRANDS;
    flow = createFlow(width, rays, -50, low);
    updated = -1;
    const index = new Uint32Array(rays * (STEPS + 1));
    for (let n = 0, k = 0; n < rays; n++) { for (let s = 0; s < STEPS; s++) index[k++] = n * STEPS + s; index[k++] = 0xffffffff; }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.deleteTexture(film);
    film = floatTexture(gl, 2, gl.RG16F, gl.RG, gl.HALF_FLOAT, canvas.width, canvas.height, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, film, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, samples);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, finest, gl.RG16F, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, samples);
  };

  const spin = (view) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindBuffer(gl.ARRAY_BUFFER, spots);
    if (view.time - updated > 0.03) { gl.bufferData(gl.ARRAY_BUFFER, flow(view.time), gl.DYNAMIC_DRAW); updated = view.time; }
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    threads({ ...view, inverse: 1, steps: STEPS, strands: STRANDS, count, weight: (0.4 * (view.low + 50) * view.dpr) / rays });
    gl.drawElements(gl.LINE_STRIP, rays * (STEPS + 1), gl.UNSIGNED_INT, 0);
    gl.disableVertexAttribArray(0);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawn);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, smooth);
    gl.blitFramebuffer(0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  };

  const ease = (from, to, x) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };
  return (view) => {
    if (key !== (key = `${canvas.width}x${canvas.height}:${view.rings}:${view.low}`)) fit(view);
    const wound = 1 - ease(0.02, 0.16, view.morph), loose = ease(0, 0.12, view.morph);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.BLEND);
    if (loose > 0) spin(view);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (wound > 0) { hole({ ...view, light: 0, presence: wound }); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    if (loose > 0) { develop({ ...view, density: 2, presence: loose }); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  };
}

function runBackdrop(canvas, { header, portrait }) {
  const gl = openCanvas(canvas);
  if (!gl) return; // The page is complete without its backdrop.
  const draw = createBackdrop(gl), still = matchMedia("(prefers-reduced-motion: reduce)");
  const mouse = { x: 0, y: 0, turnX: 0, turnY: 0, mass: 0, inside: false }, eased = { ...mouse };
  let morph = 0, heading = 0, held = 0, last = null, time = 0;

  const color = (name) => {
    const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  };
  const place = (element) => {
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return { left: left + scrollX, top: top + scrollY, right: right + scrollX, bottom: bottom + scrollY, width, height };
  };
  const follow = (seconds) => {
    const near = 1 - Math.exp(-seconds * 9), slow = 1 - Math.exp(-seconds * 2.5);
    for (const axis of ["x", "y"]) eased[axis] += (mouse[axis] - eased[axis]) * near;
    for (const axis of ["turnX", "turnY", "mass"]) eased[axis] += (mouse[axis] - eased[axis]) * slow;
  };
  const advance = (seconds) => {
    time += seconds;
    const moving = morph !== heading;
    morph = heading ? Math.min(1, morph + seconds / SECONDS.morph) : Math.max(0, morph - seconds / SECONDS.morph);
    held = moving ? 0 : held + seconds;
    if (held > (heading ? SECONDS.flow : SECONDS.hole)) { heading = 1 - heading; held = 0; }
  };
  const describe = () => {
    const { clientWidth: width, clientHeight: height } = canvas, dpr = Math.min(devicePixelRatio, 2);
    const photo = place(portrait), text = place(header), wide = width > 800, unit = wide ? Math.min(width / 95, 17) : 8;
    return {
      width, height, dpr, unit, time, morph, size: [width, height], rings: wide ? 24 : 13,
      // Beside the photo: up and to its left on wide screens, in the empty space to its right on phones.
      center: wide ? [photo.left - 7.6 * unit, photo.top - 1.2 * unit] : [(photo.right + width) / 2, photo.top + photo.height * 0.42],
      low: Math.round(photo.top + photo.height * 0.62),
      words: [text.left, text.top, Math.min(text.right, text.left + 620), text.bottom],
      tilt: 1.37 - 0.085 * eased.turnY + 0.03 * Math.sin(time * 0.31), roll: -0.16 + 0.13 * eased.turnX + 0.03 * Math.sin(time * 0.23),
      mass: [eased.x, eased.y, FULL_MASS * eased.mass], reach: 6 + 100 * (1 - Math.exp(-time / 1.4)),
      quiet: color("--quiet"), accent: color("--accent"),
    };
  };
  const paint = () => {
    const width = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2)), height = Math.round(canvas.clientHeight * Math.min(devicePixelRatio, 2));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    draw(describe());
  };
  const frame = (now) => {
    if (still.matches) { time = 20; morph = heading = held = 0; paint(); last = null; return; }
    requestAnimationFrame(frame);
    const seconds = Math.min(0.1, (now - (last ?? now)) / 1000);
    last = now;
    if (scrollY > canvas.clientHeight) return;
    follow(seconds);
    advance(seconds);
    paint();
  };

  addEventListener("pointermove", ({ pointerType, pageX, pageY, clientX, clientY }) => {
    if (pointerType === "touch") return;
    if (!mouse.inside) Object.assign(eased, { x: pageX, y: pageY });
    Object.assign(mouse, { x: pageX, y: pageY, turnX: (clientX / innerWidth) * 2 - 1, turnY: (clientY / innerHeight) * 2 - 1, mass: 1, inside: true });
  });
  document.documentElement.addEventListener("pointerleave", () => Object.assign(mouse, { mass: 0, turnX: 0, turnY: 0, inside: false }));
  const redraw = () => still.matches && requestAnimationFrame(frame);
  addEventListener("resize", redraw);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  still.addEventListener("change", () => requestAnimationFrame(frame));
  requestAnimationFrame(frame);
}

runBackdrop(document.querySelector(".backdrop"), { header: document.querySelector("header > div"), portrait: document.querySelector(".portrait") });
