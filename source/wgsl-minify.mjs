// Minifier of the WGSL inside `/*wgsl*/` template literals, shared by the
// bundler (build.mjs) and the shader check (tools/wgsl.mjs), so that the check
// validates the same text the page ships. It drops `//` comments and squeezes
// whitespace around punctuation; it stops at the first nested backtick, which is
// why `${}` must not be interpolated inside a `/*wgsl*/` literal.
export const minifyWgsl = (s) => s.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').replace(/ ?([{}()\[\];,:=+\-*\/<>&|!%@^~?]) ?/g, '$1').trim();

/** Replace every `/*wgsl*\/` literal of a JavaScript source with its minified text. */
export const minifyWgslLiterals = (js) => js.replace(/\/\*wgsl\*\/`([^`]*)`/g, (_, w) => '`' + minifyWgsl(w) + '`');
