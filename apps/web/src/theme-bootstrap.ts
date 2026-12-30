export const themeBootstrapCode =
  '(()=>{try{var r=document.documentElement,t=localStorage.getItem("unquote-theme"),v=t==="light"||t==="dark"||t==="system"?t:"system",d=v==="dark"||(v==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);r.classList.toggle("dark",d);if(v==="system")delete r.dataset.theme;else r.dataset.theme=v;r.style.colorScheme=d?"dark":"light"}catch{}})()';

// Hash kept in sync with apps/web/public/_headers and verified by privacy-boundary.test.ts.
export const themeBootstrapScript = `<script>${themeBootstrapCode}</script>`;

export const addThemeBootstrap = (html: string) =>
  html.includes(themeBootstrapScript)
    ? html
    : html.replace('<link rel="manifest"', `${themeBootstrapScript}\n    <link rel="manifest"`);
