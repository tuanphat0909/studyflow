/*
 * MAE101 problem generators: unlimited practice for each problem type, in English
 * (the exam is in English). Every call builds a new problem with new numbers, its final
 * answer, and the worked solution step by step with the common mistake at the risky step.
 * Answers are integers, simple fractions or short decimals so they can be typed exactly.
 * Each problem also carries `check`: the quantity computed independently (numerically)
 * that the tests compare against the stated answer.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MathGen = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const ri = (a, b, rnd) => a + Math.floor(rnd() * (b - a + 1));
  const pick = (list, rnd) => list[Math.floor(rnd() * list.length)];
  const sgn = n => (n < 0 ? '− ' + Math.abs(n) : '+ ' + n);
  const frac = (p, q) => {
    const g = (a, b) => (b ? g(b, a % b) : Math.abs(a));
    const d = g(p, q) || 1;
    const [n, m] = q / d < 0 ? [-p / d, -q / d] : [p / d, q / d];
    return m === 1 ? String(n) : n + '/' + m;
  };
  // Random coefficients can be 1: write x² instead of 1x², − x instead of − 1x, sin(x), e^(x),
  // and x instead of x^1. A 1 that is part of a number (21x, 0.1x) is kept.
  const tidy = s => String(s)
    .replace(/(^|[^\d.,])1(?=x|e\^|sin|cos|ln)/g, '$1')
    .replace(/x\^1(?![\d.])/g, 'x');
  const tidySteps = steps => (steps || []).map(st => Object.assign({}, st, st.do ? { do: tidy(st.do) } : {}, st.mistake ? { mistake: tidy(st.mistake) } : {}));
  const num = (q, value, display, steps, check) => ({ type: 'number', q: tidy(q), value, display: display || String(value), steps: tidySteps(steps), check, generated: true });
  const integrate = (f, a, b, h) => { let s = 0; const step = h || 1e-4; for (let x = a; x < b; x += step) s += f(x + step / 2) * step; return s; };
  const deriv = (f, x) => (f(x + 1e-5) - f(x - 1e-5)) / 2e-5;

  const GEN = {
    // Ch1: domain
    'm-t1': rnd => {
      const a = ri(-3, 3, rnd);
      const b = a + ri(2, 7, rnd);
      return num('How many integers belong to the domain of f(x) = √(x ' + sgn(-a) + ') · √(' + b + ' − x)?', b - a + 1, null, [
        { do: 'x ' + sgn(-a) + ' ≥ 0 ⇒ x ≥ ' + a, mistake: 'Using > 0 for a square root drops the endpoint ' + a + '.' },
        { do: b + ' − x ≥ 0 ⇒ x ≤ ' + b },
        { do: 'Integers from ' + a + ' to ' + b + ': ' + b + ' − (' + a + ') + 1 = ' + (b - a + 1), mistake: 'Forgetting the +1 when counting both endpoints.' },
      ], () => { let c = 0; for (let x = a - 5; x <= b + 5; x++) if (x - a >= 0 && b - x >= 0) c++; return c; });
    },
    // Ch1: composition
    'm-t2': rnd => {
      const p = ri(2, 4, rnd);
      const q = ri(-3, 3, rnd);
      const t = ri(-2, 3, rnd);
      const inner = p * t + q;
      return num('f(x) = ' + p + 'x ' + sgn(q) + ', g(x) = x². Find (g∘f)(' + t + ').', inner * inner, null, [
        { do: '(g∘f)(' + t + ') = g(f(' + t + ')): compute f first', mistake: 'Reversed order: f(g(' + t + ')) = ' + (p * t * t + q) + '.' },
        { do: 'f(' + t + ') = ' + p + '·(' + t + ') ' + sgn(q) + ' = ' + inner },
        { do: 'g(' + inner + ') = ' + inner * inner, mistake: 'Squaring a negative number and keeping the minus sign.' },
      ], () => (p * t + q) ** 2);
    },
    // Ch1: transformations
    'm-t17': rnd => {
      const h = ri(1, 4, rnd);
      const k = ri(-5, 5, rnd);
      const t = h + ri(1, 4, rnd);
      const v = (t - h) ** 2 + k;
      return num('The graph of f(x) = x² is shifted ' + h + ' units to the right and ' + (k >= 0 ? k + ' units up' : -k + ' units down') + ' to give g. Find g(' + t + ').', v, null, [
        { do: 'Right ' + h + ': f(x − ' + h + ')', mistake: 'Writing f(x + ' + h + ') for a shift to the right.' },
        { do: 'g(x) = (x − ' + h + ')² ' + sgn(k) },
        { do: 'g(' + t + ') = ' + (t - h) ** 2 + ' ' + sgn(k) + ' = ' + v },
      ], () => (t - h) ** 2 + k);
    },
    // Ch2: 0/0 limits
    'm-t3': rnd => {
      const kind = pick(['square', 'trinomial', 'sin', 'root'], rnd);
      if (kind === 'square') {
        const a = ri(1, 6, rnd);
        return num('Evaluate lim(x→' + a + ') (x² − ' + a * a + ')/(x − ' + a + ').', 2 * a, null, [
          { do: 'Substitute x = ' + a + ': 0/0 ⇒ simplify' },
          { do: 'x² − ' + a * a + ' = (x − ' + a + ')(x + ' + a + ')', mistake: 'Factoring as (x − ' + a + ')².' },
          { do: 'Cancel: x + ' + a + ' → ' + 2 * a },
        ], () => { const x = a + 1e-6; return (x * x - a * a) / (x - a); });
      }
      if (kind === 'trinomial') {
        const a = ri(1, 5, rnd);
        let b = ri(-4, 5, rnd);
        if (b === a) b = a + 2;
        return num('Evaluate lim(x→' + a + ') (x² ' + sgn(-(a + b)) + 'x ' + sgn(a * b) + ')/(x − ' + a + ').', a - b, null, [
          { do: 'x = ' + a + ' is a root of the numerator ⇒ factor (x − ' + a + ')' },
          { do: 'x² ' + sgn(-(a + b)) + 'x ' + sgn(a * b) + ' = (x − ' + a + ')(x ' + sgn(-b) + ')', mistake: 'Wrong sign for the other root.' },
          { do: 'Cancel: x ' + sgn(-b) + ' → ' + (a - b) },
        ], () => { const x = a + 1e-6; return (x * x - (a + b) * x + a * b) / (x - a); });
      }
      if (kind === 'sin') {
        const k = ri(2, 9, rnd);
        return num('Evaluate lim(x→0) sin(' + k + 'x)/x.', k, null, [
          { do: 'sin(' + k + 'x)/x = ' + k + ' · sin(' + k + 'x)/(' + k + 'x)' },
          { do: '→ ' + k + ' · 1 = ' + k, mistake: 'Answering 1 from "sin x / x → 1".' },
        ], () => Math.sin(k * 1e-7) / 1e-7);
      }
      const c = ri(1, 5, rnd);
      return num('Evaluate lim(x→0) (√(x + ' + c * c + ') − ' + c + ')/x.', 1 / (2 * c), frac(1, 2 * c), [
        { do: 'Multiply by the conjugate √(x + ' + c * c + ') + ' + c },
        { do: 'Numerator = x ⇒ 1/(√(x + ' + c * c + ') + ' + c + ')', mistake: 'Writing the numerator as x + ' + c * c + ' − ' + c + ' (forgetting to square ' + c + ').' },
        { do: '→ 1/' + 2 * c },
      ], () => (Math.sqrt(1e-8 + c * c) - c) / 1e-8);
    },
    // Ch2: limits at infinity
    'm-t4': rnd => {
      const p = ri(1, 9, rnd);
      const q = ri(1, 6, rnd);
      const r = ri(-5, 5, rnd);
      const s = ri(1, 7, rnd);
      return num('Evaluate lim(x→∞) (' + p + 'x² ' + sgn(r) + 'x)/(' + q + 'x² + ' + s + ').', p / q, frac(p, q), [
        { do: 'Degree of top = degree of bottom = 2' },
        { do: 'Ratio of leading coefficients: ' + p + '/' + q, mistake: 'Using the constant terms or the x-coefficients.' },
      ], () => { const x = 1e7; return (p * x * x + r * x) / (q * x * x + s); });
    },
    // Ch2: continuity, find m
    'm-t5': rnd => {
      if (rnd() < 0.5) {
        const a = ri(1, 6, rnd);
        return num('f(x) = (x² − ' + a * a + ')/(x − ' + a + ') for x ≠ ' + a + ' and f(' + a + ') = m. Find m so that f is continuous at ' + a + '.', 2 * a, null, [
          { do: 'Simplify: x + ' + a },
          { do: 'limit = ' + 2 * a + ' ⇒ m = ' + 2 * a, mistake: 'Substituting x = ' + a + ' into the original fraction, getting 0/0, and setting m = 0.' },
        ], () => { const x = a + 1e-6; return (x * x - a * a) / (x - a); });
      }
      const a = ri(1, 3, rnd);
      const k = ri(1, 3, rnd);
      return num('f(x) = x + m for x < ' + a + ' and f(x) = ' + k + 'x² for x ≥ ' + a + '. Find m so that f is continuous at ' + a + '.', k * a * a - a, null, [
        { do: 'Left limit: ' + a + ' + m', mistake: 'Using the x ≥ ' + a + ' piece for the left limit.' },
        { do: 'Right limit = f(' + a + ') = ' + k * a * a },
        { do: a + ' + m = ' + k * a * a + ' ⇒ m = ' + (k * a * a - a) },
      ], () => k * a * a - a);
    },
    // Ch3: derivative of a polynomial at a point
    'm-t6': rnd => {
      const a = ri(1, 3, rnd);
      const b = ri(-3, 3, rnd);
      const c = ri(-5, 5, rnd);
      const t = ri(-2, 2, rnd);
      const v = 3 * a * t * t + 2 * b * t + c;
      return num('f(x) = ' + a + 'x³ ' + sgn(b) + 'x² ' + sgn(c) + 'x. Find f′(' + t + ').', v, null, [
        { do: 'f′(x) = ' + 3 * a + 'x² ' + sgn(2 * b) + 'x ' + sgn(c), mistake: 'Differentiating ' + c + 'x as ' + c + 'x² or 0.' },
        { do: 'Substitute x = ' + t + ': ' + v },
      ], () => deriv(x => a * x ** 3 + b * x * x + c * x, t));
    },
    // Ch3: chain rule
    'm-t7': rnd => {
      const p = ri(2, 3, rnd);
      const q = ri(-2, 2, rnd);
      const n = ri(2, 4, rnd);
      const t = ri(0, 1, rnd);
      const v = n * p * (p * t + q) ** (n - 1);
      return num('f(x) = (' + p + 'x ' + sgn(q) + ')^' + n + '. Find f′(' + t + ').', v, null, [
        { do: 'f′(x) = ' + n + '(' + p + 'x ' + sgn(q) + ')^' + (n - 1) + ' · ' + p, mistake: 'Forgetting the inner derivative (× ' + p + ').' },
        { do: 'At x = ' + t + ': ' + n + '·(' + (p * t + q) + ')^' + (n - 1) + '·' + p + ' = ' + v },
      ], () => deriv(x => (p * x + q) ** n, t));
    },
    // Ch3: implicit differentiation on a circle
    'm-t8': rnd => {
      const [x0, y0] = pick([[3, 4], [4, 3], [5, 12], [12, 5], [6, 8], [8, 6]], rnd);
      const r2 = x0 * x0 + y0 * y0;
      return num('x² + y² = ' + r2 + '. Find y′ at (' + x0 + ', ' + y0 + ').', -x0 / y0, frac(-x0, y0), [
        { do: 'Differentiate both sides: 2x + 2y·y′ = 0', mistake: 'Differentiating y² as 2y (no y′).' },
        { do: 'y′ = −x/y = −' + x0 + '/' + y0 },
      ], () => deriv(x => Math.sqrt(r2 - x * x), x0));
    },
    // Ch3: tangent line
    'm-t9': rnd => {
      const t = ri(1, 5, rnd);
      return num('The tangent line to y = x² at x = ' + t + ' meets the y-axis at y = ?', -t * t, null, [
        { do: 'f(' + t + ') = ' + t * t + ', f′(' + t + ') = ' + 2 * t },
        { do: 'y = ' + t * t + ' + ' + 2 * t + '(x − ' + t + ') = ' + 2 * t + 'x − ' + t * t, mistake: 'Writing y = f′(a)x + f(a) (forgetting − a).' },
        { do: 'x = 0: y = −' + t * t },
      ], () => t * t + 2 * t * (0 - t));
    },
    // Ch3: linear approximation of a square root
    'm-t18': rnd => {
      const a = pick([4, 9, 16, 25], rnd);
      const r = Math.sqrt(a);
      const dx = pick([0.1, 0.2, 0.4, 0.5], rnd) * (rnd() < 0.5 ? 1 : -1);
      const v = Math.round((r + dx / (2 * r)) * 1e6) / 1e6;
      const xs = Math.round((a + dx) * 10) / 10;
      return num('Use the linearization of f(x) = √x at a = ' + a + ' to estimate √' + xs + '.', v, String(v), [
        { do: 'f(' + a + ') = ' + r + ', f′(x) = 1/(2√x) ⇒ f′(' + a + ') = 1/' + 2 * r, mistake: 'Using f′(x) = 1/√x.' },
        { do: 'L(' + xs + ') = ' + r + ' + (1/' + 2 * r + ')(' + dx + ') = ' + v },
      ], () => r + dx / (2 * r));
    },
    // Ch4: max on an interval
    'm-t10': rnd => {
      const h = ri(1, 4, rnd);
      const c = ri(-3, 5, rnd);
      const b = 2 * h;
      const right = h + ri(1, 3, rnd);
      const v = -h * h + b * h + c;
      return num('Find the absolute maximum of f(x) = −x² + ' + b + 'x ' + sgn(c) + ' on [0, ' + right + '].', v, null, [
        { do: 'f′(x) = −2x + ' + b + ' = 0 ⇒ x = ' + h + ' (inside the interval)' },
        { do: 'f(0) = ' + c + ', f(' + h + ') = ' + v + ', f(' + right + ') = ' + (-right * right + b * right + c), mistake: 'Not comparing with the endpoint values.' },
        { do: 'Largest: ' + v },
      ], () => { let m = -Infinity; for (let x = 0; x <= right; x += 1e-3) m = Math.max(m, -x * x + b * x + c); return m; });
    },
    // Ch4: inflection point of a cubic
    'm-t19': rnd => {
      const p = ri(-4, 4, rnd);
      const q = ri(-6, 6, rnd);
      return num('Find the x-coordinate of the inflection point of f(x) = x³ ' + sgn(-3 * p) + 'x² ' + sgn(q) + 'x + 1.', p, null, [
        { do: 'f′ = 3x² ' + sgn(-6 * p) + 'x ' + sgn(q) },
        { do: 'f″ = 6x ' + sgn(-6 * p) + ' = 0 ⇒ x = ' + p, mistake: 'Solving f′ = 0 (critical numbers) instead of f″ = 0.' },
        { do: 'f″ changes sign at x = ' + p + ' ⇒ inflection point' },
      ], () => { const f2 = x => deriv(y => deriv(z => z ** 3 - 3 * p * z * z + q * z + 1, y), x); return f2(p - 0.5) * f2(p + 0.5) < 0 ? p : NaN; });
    },
    // Ch4: L'Hospital
    'm-t11': rnd => {
      const k = ri(2, 6, rnd);
      if (rnd() < 0.5) {
        return num('Evaluate lim(x→0) (e^(' + k + 'x) − 1)/x.', k, null, [
          { do: '0/0 ⇒ L\'Hospital: ' + k + 'e^(' + k + 'x)/1', mistake: 'Differentiating e^(' + k + 'x) as e^(' + k + 'x) (missing × ' + k + ').' },
          { do: '→ ' + k },
        ], () => (Math.exp(k * 1e-7) - 1) / 1e-7);
      }
      return num('Evaluate lim(x→0) (1 − cos(' + k + 'x))/x².', k * k / 2, frac(k * k, 2), [
        { do: 'L\'Hospital: ' + k + 'sin(' + k + 'x)/(2x)' },
        { do: 'Again: ' + k * k + 'cos(' + k + 'x)/2 → ' + frac(k * k, 2), mistake: 'Stopping after one step although it is still 0/0.' },
      ], () => (1 - Math.cos(k * 1e-4)) / 1e-8);
    },
    // Ch4: optimisation
    'm-t12': rnd => {
      if (rnd() < 0.5) {
        const s = 2 * ri(3, 12, rnd);
        return num('Two positive numbers have sum ' + s + '. Find the maximum of their product.', (s / 2) ** 2, null, [
          { do: 'P = x(' + s + ' − x)' },
          { do: 'P′ = ' + s + ' − 2x = 0 ⇒ x = ' + s / 2 },
          { do: 'P = ' + (s / 2) ** 2, mistake: 'Answering x = ' + s / 2 + ' although the product was asked.' },
        ], () => { let m = 0; for (let x = 0; x <= s; x += 1e-3) m = Math.max(m, x * (s - x)); return m; });
      }
      const L = 4 * ri(5, 15, rnd);
      return num('A rectangular field along a wall is fenced on three sides with ' + L + ' m of fencing. Find the maximum area (m²).', L * L / 8, null, [
        { do: 'Two sides x perpendicular to the wall, one side ' + L + ' − 2x', mistake: 'Fencing four sides: 2x + 2y = ' + L + '.' },
        { do: 'A = x(' + L + ' − 2x), A′ = ' + L + ' − 4x = 0 ⇒ x = ' + L / 4 },
        { do: 'A = ' + L / 4 + '·' + L / 2 + ' = ' + L * L / 8 },
      ], () => { let m = 0; for (let x = 0; x <= L / 2; x += 1e-3) m = Math.max(m, x * (L - 2 * x)); return m; });
    },
    // Ch4: antiderivative with a condition
    'm-t13': rnd => {
      const n = ri(1, 3, rnd);
      const k = ri(1, 6, rnd);
      const t = 2;
      const a = n + 1;
      const v = t ** a + (k - 1);
      return num('F is an antiderivative of ' + a + 'x^' + n + ' with F(1) = ' + k + '. Find F(' + t + ').', v, null, [
        { do: 'F(x) = x^' + a + ' + C', mistake: 'Forgetting C (or the power rule coefficient).' },
        { do: 'F(1) = 1 + C = ' + k + ' ⇒ C = ' + (k - 1) },
        { do: 'F(' + t + ') = ' + t ** a + ' + ' + (k - 1) + ' = ' + v },
      ], () => k + integrate(x => a * x ** n, 1, t));
    },
    // Ch5: Riemann sums
    'm-t20': rnd => {
      const n = pick([2, 4], rnd);
      const b = n === 2 ? pick([2, 4], rnd) : 2;
      const dx = b / n;
      const right = rnd() < 0.5;
      const pts = Array.from({ length: n }, (_, i) => (right ? (i + 1) : i) * dx);
      const v = pts.reduce((s, x) => s + x * x, 0) * dx;
      return num('Compute ' + (right ? 'R' : 'L') + '_' + n + ' (' + (right ? 'right' : 'left') + ' endpoints) for f(x) = x² on [0, ' + b + '].', v, String(v), [
        { do: 'Δx = ' + b + '/' + n + ' = ' + dx },
        { do: (right ? 'Right' : 'Left') + ' endpoints: ' + pts.join(', '), mistake: 'Using the ' + (right ? 'left' : 'right') + ' endpoints instead.' },
        { do: '(' + pts.map(x => x * x).join(' + ') + ')·' + dx + ' = ' + v },
      ], () => pts.reduce((s, x) => s + x * x * dx, 0));
    },
    // Ch5: definite integral / average value
    'm-t14': rnd => {
      if (rnd() < 0.5) {
        const p = ri(1, 4, rnd);
        const q = ri(-3, 5, rnd);
        const b = ri(1, 4, rnd);
        const v = p * b * b / 2 + q * b;
        return num('Evaluate ∫₀^' + b + ' (' + p + 'x ' + sgn(q) + ') dx.', v, frac(p * b * b + 2 * q * b, 2), [
          { do: 'Antiderivative: ' + p + 'x²/2 ' + sgn(q) + 'x' },
          { do: 'Evaluate: ' + p + '·' + b * b + '/2 ' + sgn(q * b) + ' − 0 = ' + frac(p * b * b + 2 * q * b, 2), mistake: 'Forgetting to divide by 2 when integrating x.' },
        ], () => integrate(x => p * x + q, 0, b));
      }
      const b = 3 * ri(1, 3, rnd);
      return num('Find the average value of f(x) = x² on [0, ' + b + '].', b * b / 3, null, [
        { do: '∫₀^' + b + ' x² dx = ' + b ** 3 + '/3' },
        { do: 'Divide by the length ' + b + ': ' + b * b / 3, mistake: 'Forgetting to divide by (b − a).' },
      ], () => integrate(x => x * x, 0, b) / b);
    },
    // Ch5: substitution
    'm-t15': rnd => {
      const n = ri(1, 4, rnd);
      const v = (2 ** (n + 1) - 1) / (n + 1);
      return num('Evaluate ∫₀¹ 2x(x² + 1)^' + n + ' dx.', v, frac(2 ** (n + 1) - 1, n + 1), [
        { do: 'u = x² + 1, du = 2x dx; limits 0 → 1, 1 → 2', mistake: 'Keeping the limits 0 and 1 for u.' },
        { do: '∫₁² u^' + n + ' du = [u^' + (n + 1) + '/' + (n + 1) + ']₁²' },
        { do: '= (' + 2 ** (n + 1) + ' − 1)/' + (n + 1) + ' = ' + frac(2 ** (n + 1) - 1, n + 1) },
      ], () => integrate(x => 2 * x * (x * x + 1) ** n, 0, 1, 1e-5));
    },
    // Ch5: improper integrals
    'm-t16': rnd => {
      const p = ri(2, 5, rnd);
      return num('Evaluate ∫₁^∞ dx/x^' + p + '.', 1 / (p - 1), frac(1, p - 1), [
        { do: 'p = ' + p + ' > 1 ⇒ converges' },
        { do: '[−1/(' + (p - 1) + 'x^' + (p - 1) + ')]₁^∞ = 1/' + (p - 1), mistake: 'Forgetting to divide by ' + (p - 1) + ' in the antiderivative.' },
      ], () => integrate(x => x ** -p, 1, 2000, 1e-3));
    },
    // Extra: exponential growth (separable dy/dt = ky)
    'm-t21': rnd => {
      const y0 = pick([100, 200, 300, 500, 1000], rnd);
      const T = ri(2, 6, rnd);
      const n = ri(2, 4, rnd);
      const v = y0 * 2 ** n;
      return num('A population starts at ' + y0 + ' and doubles every ' + T + ' hours (dy/dt = ky). How many after ' + n * T + ' hours?', v, null, [
        { do: 'dy/dt = ky ⇒ y = ' + y0 + '·e^(kt); doubling every ' + T + ' h ⇒ y = ' + y0 + '·2^(t/' + T + ')' },
        { do: 't = ' + n * T + ': 2^' + n + ' = ' + 2 ** n, mistake: 'Treating the growth as linear: ' + y0 + ' + ' + n + '·' + y0 + '.' },
        { do: 'y = ' + y0 + '·' + 2 ** n + ' = ' + v },
      ], () => { const k = Math.log(2) / T; return y0 * Math.exp(k * n * T); });
    },
    // Extra: volume of revolution by disks
    'm-t22': rnd => {
      const a = ri(1, 3, rnd);
      const b = ri(1, 3, rnd);
      return num('Rotate y = ' + a + 'x, 0 ≤ x ≤ ' + b + ', about the x-axis. The volume is kπ. Find k.', a * a * b ** 3 / 3, frac(a * a * b ** 3, 3), [
        { do: 'V = π∫₀^' + b + ' (' + a + 'x)² dx = π∫₀^' + b + ' ' + a * a + 'x² dx', mistake: 'Forgetting to square the radius ' + a + 'x.' },
        { do: '= π·' + a * a + '·' + b ** 3 + '/3 = ' + frac(a * a * b ** 3, 3) + 'π' },
      ], () => integrate(x => (a * x) ** 2, 0, b));
    },
  };

  function generate(topicId, count, rnd) {
    const g = GEN[topicId];
    if (!g) return [];
    const random = rnd || Math.random;
    const out = [];
    const seen = new Set();
    for (let tries = 0; out.length < count && tries < count * 10; tries++) {
      const p = g(random);
      if (seen.has(p.q)) continue; // no duplicate problems in one batch
      seen.add(p.q);
      out.push(p);
    }
    return out;
  }

  return { generate, topics: Object.keys(GEN) };
});
