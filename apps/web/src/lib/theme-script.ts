// The theme, set before the page is painted (OQ-152): the rule of lib/theme.ts as a few lines of
// plain script, which app/layout.tsx puts in the <head> with the request's nonce. Kept apart
// from lib/theme.ts so the layout, rendered on the server, can read it. TC-A11Y-016 runs these
// lines beside the app's own code and holds the two to the same answer.
export const THEME_KEY = 'dp.theme';
export const DEVICE_DARK = '(prefers-color-scheme: dark)';
/** Shown inside the public site's own page, which decides how it looks (OQ-147): never dark. */
export const ALWAYS_LIGHT = '/wall/window';

export const THEME_SCRIPT = `(function(){var r=document.documentElement;function a(){var c=null;try{c=localStorage.getItem('${THEME_KEY}')}catch(e){}var d=location.pathname!=='${ALWAYS_LIGHT}'&&(c==='dark'||(c==='system'&&matchMedia('${DEVICE_DARK}').matches));if(d)r.setAttribute('data-theme','dark');else r.removeAttribute('data-theme')}a();try{matchMedia('${DEVICE_DARK}').addEventListener('change',a)}catch(e){}addEventListener('storage',function(e){if(e.key==='${THEME_KEY}')a()})})();`;
