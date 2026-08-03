import { useEffect, useRef } from 'react';

/**
 * The room the product sits in: slow dichroic haze, like a projector beam
 * through dust. Coral and cyan are the same two channels the interface uses for
 * generated and recorded material, so even the background states the rule.
 *
 * Drawn at half resolution on a single quad, paused whenever the document is
 * hidden, and skipped entirely without WebGL or under reduced motion.
 */
const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAGMENT = `precision mediump float;
uniform vec2 res;
uniform float time;
uniform float energy;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 q = vec2(uv.x * res.x / res.y, uv.y);

  float drift = fbm(q * 1.5 + vec2(time * 0.026, time * 0.011));
  float bloom = fbm(q * 2.6 + vec2(drift, -time * 0.019));

  // Two lights entering from opposite corners, meeting in the middle.
  float warm = pow(max(0.0, 1.0 - length(uv - vec2(0.08, 0.9)) * 0.72), 2.2);
  float cold = pow(max(0.0, 1.0 - length(uv - vec2(0.96, 0.06)) * 0.78), 2.2);

  vec3 color = vec3(0.98, 0.35, 0.17) * warm * (0.3 + drift * 1.5)
             + vec3(0.22, 0.74, 0.92) * cold * (0.22 + bloom * 1.3);

  // A slow horizontal sweep keeps the field from ever settling.
  color *= 0.6 + 0.4 * smoothstep(-0.4, 1.4, uv.x + sin(time * 0.09) * 0.7);
  color *= energy;

  // Dither, or the low-luminance ramps band badly on a dark panel.
  color += (hash(gl_FragCoord.xy + time) - 0.5) * 0.006;
  gl_FragColor = vec4(color, 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

export function Atmosphere({ energy = 1, className = '' }: { energy?: number; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const energyRef = useRef(energy);
  energyRef.current = energy;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const gl = canvas.getContext('webgl', { antialias: false, depth: false, alpha: false });
    if (!gl) return;

    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const resUniform = gl.getUniformLocation(program, 'res');
    const timeUniform = gl.getUniformLocation(program, 'time');
    const energyUniform = gl.getUniformLocation(program, 'energy');

    const resize = () => {
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * 0.5));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * 0.5));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(resUniform, canvas.width, canvas.height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    let frame = 0;
    const started = performance.now();
    const draw = () => {
      gl.uniform1f(timeUniform, (performance.now() - started) / 1000);
      gl.uniform1f(energyUniform, energyRef.current);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      frame = requestAnimationFrame(draw);
    };
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) frame = requestAnimationFrame(draw);
    };
    document.addEventListener('visibilitychange', onVisibility);
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
      observer.disconnect();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, []);

  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {/* Painted base. Carries the two lights on its own, so a machine without
          WebGL gets a still room rather than an empty one. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(58% 76% at 6% 96%, oklch(0.42 0.15 36 / 0.5), transparent 72%),' +
            'radial-gradient(52% 70% at 98% 2%, oklch(0.4 0.1 203 / 0.42), transparent 70%)',
        }}
      />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full mix-blend-screen" />
    </div>
  );
}
