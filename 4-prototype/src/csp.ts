// Imported first so that violations during the evaluation of other modules are recorded too.
export const csp: any[] = [];
document.addEventListener("securitypolicyviolation", (e) => {
  csp.push({ dir: e.violatedDirective, eff: e.effectiveDirective, blocked: e.blockedURI, sample: e.sample, src: e.sourceFile, line: e.lineNumber, policy: e.originalPolicy, t: performance.now() });
});
