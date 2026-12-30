// ClipVault inline SVG icon set — minimalist UI icons + authentic full-color app brand logos

const SVG_BASE = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

let _gradSeq = 0;
function uid(prefix) {
  _gradSeq += 1;
  return `${prefix}-${_gradSeq}`;
}

function makeInstagramLogo() {
  const g1 = uid("cv-ig-a");
  const g2 = uid("cv-ig-b");
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <radialGradient id="${g1}" cx="30%" cy="107%" r="150%">
        <stop offset="0%" stop-color="#fdf497"/>
        <stop offset="5%" stop-color="#fdf497"/>
        <stop offset="45%" stop-color="#fd5949"/>
        <stop offset="60%" stop-color="#d6249f"/>
        <stop offset="90%" stop-color="#285AEB"/>
      </radialGradient>
      <linearGradient id="${g2}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#4c68d7" stop-opacity="0.35"/>
        <stop offset="45%" stop-color="#8a3ab9" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect width="24" height="24" rx="6" fill="url(#${g1})"/>
    <rect width="24" height="24" rx="6" fill="url(#${g2})"/>
    <rect x="4.6" y="4.6" width="14.8" height="14.8" rx="4.4" fill="none" stroke="#fff" stroke-width="1.7"/>
    <circle cx="12" cy="12" r="3.55" fill="none" stroke="#fff" stroke-width="1.7"/>
    <circle cx="16.1" cy="7.9" r="1.08" fill="#fff"/>
  </svg>`;
}

function makeYouTubeLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="1" y="4" width="22" height="16" rx="4.6" fill="#FF0000"/>
    <path d="M10 8.85 15.8 12 10 15.15V8.85Z" fill="#fff"/>
  </svg>`;
}

function makeFacebookLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#1877F2"/>
    <path d="M15.65 15.23l.49-3.17h-3.04v-2.06c0-.87.43-1.71 1.79-1.71h1.39V5.59s-1.26-.21-2.47-.21c-2.52 0-4.17 1.53-4.17 4.29v2.39H6.85v3.17h2.79v7.66c.56.09 1.13.13 1.72.13.58 0 1.15-.04 1.71-.13v-7.66h2.58Z" fill="#fff"/>
  </svg>`;
}

function makeXLogo() {
  return `<svg class="brand-logo brand-logo-dark" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="#0B0D10" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
    <path d="M15.86 5.5h2.29l-5 5.71L19.03 19h-4.6l-3.6-4.72L6.7 19H4.41l5.35-6.11L4.12 5.5h4.72l3.26 4.31 3.76-4.31Zm-.8 12.13h1.27L8.14 6.8H6.78l8.28 10.83Z" fill="#fff"/>
  </svg>`;
}

function makeSnapchatLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <rect width="24" height="24" rx="6" fill="#FFFC00"/>
    <path d="M12.02 4.6c-2.54 0-4.27 1.88-4.27 4.37 0 .92.1 1.72.1 1.72-.16.12-.4.19-.64.19-.27 0-.56-.09-.85-.2-.14-.05-.26-.07-.37-.07-.35 0-.62.22-.62.5 0 .35.38.58.88.77.52.2.88.34.81.69-.1.48-1.08 1.93-2.56 2.24-.2.04-.35.2-.33.4.02.27.32.49.94.64.26.06.46.12.56.34.09.21.09.52.35.67.17.1.4.12.69.12.31 0 .68-.03 1.07.02.52.07.98.35 1.49.68.62.41 1.32.87 2.53.87h.04c1.21 0 1.91-.46 2.53-.87.51-.33.97-.61 1.49-.68.39-.05.76-.02 1.07-.02.29 0 .52-.02.69-.12.26-.15.26-.46.35-.67.1-.22.3-.28.56-.34.62-.15.92-.37.94-.64.02-.2-.13-.36-.33-.4-1.48-.31-2.46-1.76-2.56-2.24-.07-.35.29-.49.81-.69.5-.19.88-.42.88-.77 0-.28-.27-.5-.62-.5-.11 0-.23.02-.37.07-.29.11-.58.2-.85.2-.24 0-.48-.07-.64-.19 0 0 .1-.8.1-1.72 0-2.49-1.73-4.37-4.27-4.37Z" fill="#fff" stroke="#111" stroke-width="0.95" stroke-linejoin="round"/>
  </svg>`;
}

function makeTikTokLogo() {
  return `<svg class="brand-logo brand-logo-dark" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="#0B0D10" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
    <path d="M13.68 5.2h2.28c.19 1.66 1.15 2.75 2.84 2.91v2.26a5.1 5.1 0 0 1-2.84-.86v4.14a4.48 4.48 0 1 1-4.48-4.48c.26 0 .51.02.76.07v2.32a2.21 2.21 0 1 0 1.44 2.09V5.2Z" fill="#25F4EE" transform="translate(-0.7 -0.55)"/>
    <path d="M13.68 5.2h2.28c.19 1.66 1.15 2.75 2.84 2.91v2.26a5.1 5.1 0 0 1-2.84-.86v4.14a4.48 4.48 0 1 1-4.48-4.48c.26 0 .51.02.76.07v2.32a2.21 2.21 0 1 0 1.44 2.09V5.2Z" fill="#FE2C55" transform="translate(0.7 0.55)"/>
    <path d="M13.68 5.2h2.28c.19 1.66 1.15 2.75 2.84 2.91v2.26a5.1 5.1 0 0 1-2.84-.86v4.14a4.48 4.48 0 1 1-4.48-4.48c.26 0 .51.02.76.07v2.32a2.21 2.21 0 1 0 1.44 2.09V5.2Z" fill="#fff"/>
  </svg>`;
}

function makePinterestLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#E60023"/>
    <path d="M12.27 5.2c-3.9 0-5.87 2.8-5.87 5.13 0 1.41.53 2.67 1.68 3.14.19.08.36 0 .41-.2l.17-.65c.05-.2.03-.27-.12-.45-.33-.39-.54-.89-.54-1.6 0-2.06 1.54-3.91 4.02-3.91 2.19 0 3.4 1.34 3.4 3.13 0 2.35-1.04 4.34-2.59 4.34-.85 0-1.49-.71-1.29-1.57.25-1.04.72-2.16.72-2.91 0-.67-.36-1.23-1.11-1.23-.88 0-1.59.91-1.59 2.13 0 .78.26 1.3.26 1.3l-1.06 4.49c-.25 1.07-.15 2.36-.08 2.91 0 .06.08.08.11.03.07-.09.96-1.19 1.27-2.29l.49-1.87c.24.46.94.86 1.69.86 2.23 0 3.74-2.03 3.74-4.75 0-2.06-1.74-3.97-4.38-3.97Z" fill="#fff"/>
  </svg>`;
}

function makeRedditLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#FF4500"/>
    <path d="M18.3 12.15a1.55 1.55 0 0 0-2.64-1.09 7.6 7.6 0 0 0-3.36-1.04l.66-2.96 2.09.45a1.1 1.1 0 1 0 .14-.62l-2.37-.51a.32.32 0 0 0-.38.24l-.74 3.39a7.65 7.65 0 0 0-3.42 1.05 1.55 1.55 0 1 0-1.71 2.53 3 3 0 0 0-.04.45c0 2.31 2.47 4.18 5.5 4.18s5.5-1.87 5.5-4.18c0-.16-.01-.31-.04-.46a1.55 1.55 0 0 0 .81-1.43Z" fill="#fff"/>
    <circle cx="10.02" cy="13.28" r="0.96" fill="#FF4500"/>
    <circle cx="13.98" cy="13.28" r="0.96" fill="#FF4500"/>
    <path d="M9.6 15.65c.66.66 1.92.72 2.4.72s1.74-.06 2.4-.72" fill="none" stroke="#FF4500" stroke-width="0.9" stroke-linecap="round"/>
  </svg>`;
}

function makeThreadsLogo() {
  return `<svg class="brand-logo brand-logo-dark" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="#0B0D10" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
    <path d="M16.12 11.42c-.12-.06-.24-.11-.37-.16-.22-2.03-1.33-3.19-3.36-3.2h-.03c-1.22 0-2.23.52-2.85 1.46l1.12.77c.46-.7 1.19-.85 1.73-.85h.02c.67 0 1.18.2 1.5.57.24.27.4.65.47 1.12-.59-.1-1.23-.13-1.91-.09-1.92.11-3.16 1.23-3.07 2.79.04.79.44 1.47 1.1 1.92.57.38 1.3.56 2.06.52 1-.06 1.78-.44 2.33-1.13.42-.53.68-1.21.8-2.08.48.29.83.67 1.03 1.13.34.78.36 2.06-.7 3.12-.93.92-2.04 1.32-3.72 1.33-1.87-.01-3.28-.61-4.2-1.78-.86-1.09-1.3-2.66-1.32-4.68.02-2.02.46-3.59 1.32-4.68.92-1.17 2.33-1.77 4.2-1.78 1.88.01 3.31.61 4.26 1.79.46.58.81 1.3 1.05 2.15l1.34-.36c-.29-1.04-.73-1.94-1.33-2.68-1.22-1.52-3.01-2.29-5.32-2.31-2.3.02-4.06.79-5.25 2.3-1.06 1.34-1.61 3.22-1.63 5.58v.02c.02 2.36.57 4.24 1.63 5.58 1.19 1.51 2.95 2.28 5.25 2.3 2.03-.01 3.47-.55 4.66-1.74 1.56-1.55 1.51-3.5 1-4.68-.37-.86-1.07-1.55-2.02-2.01Zm-3.36 3.55c-.84.05-1.71-.33-1.75-1.14-.03-.6.43-1.27 1.8-1.35.16-.01.31-.01.47-.01.5 0 .97.05 1.4.14-.16 1.98-1.1 2.31-1.92 2.36Z" fill="#fff"/>
  </svg>`;
}

function makeTwitchLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <rect width="24" height="24" rx="6" fill="#9146FF"/>
    <path d="M6.4 4.8 4.8 7.5v10.2h3.4v2.1l2.1-2.1h2.9l5.5-5.5V4.8H6.4Zm10.8 6.8-2.3 2.3h-3.4l-2 2v-2H6.8V6.3h10.4v5.3Z" fill="#fff"/>
    <rect x="13.7" y="8.1" width="1.4" height="3.6" rx="0.2" fill="#fff"/>
    <rect x="10.2" y="8.1" width="1.4" height="3.6" rx="0.2" fill="#fff"/>
  </svg>`;
}

function makeLinkedInLogo() {
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <rect width="24" height="24" rx="5.4" fill="#0A66C2"/>
    <path d="M7.65 9.6H5.1v8.2h2.55V9.6ZM6.38 5.6a1.48 1.48 0 1 0 0 2.96 1.48 1.48 0 0 0 0-2.96ZM13.38 9.6h-2.45v8.2h2.55v-4.06c0-1.07.2-2.11 1.53-2.11 1.31 0 1.33 1.22 1.33 2.18v3.99h2.55v-4.5c0-2.2-.48-3.9-3.05-3.9-1.24 0-2.07.68-2.41 1.32h-.05V9.6Z" fill="#fff"/>
  </svg>`;
}

function makeTelegramLogo() {
  const g = uid("cv-tg");
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <linearGradient id="${g}" x1="50%" y1="0%" x2="50%" y2="100%">
        <stop offset="0%" stop-color="#37AEE2"/>
        <stop offset="100%" stop-color="#1E96C8"/>
      </linearGradient>
    </defs>
    <circle cx="12" cy="12" r="11" fill="url(#${g})"/>
    <path d="m17.34 7.3-1.97 9.3c-.15.66-.54.82-1.09.51l-3-2.21-1.45 1.39c-.16.16-.3.3-.6.3l.21-3.06 5.56-5.02c.24-.22-.05-.34-.37-.12l-6.87 4.33-2.96-.93c-.64-.2-.66-.64.13-.95l11.58-4.46c.54-.2 1.01.13.83.91Z" fill="#fff"/>
  </svg>`;
}

function makeGitHubLogo() {
  return `<svg class="brand-logo brand-logo-dark" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#181717" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
    <path d="M12 5.2a6.9 6.9 0 0 0-2.18 13.45c.35.06.47-.15.47-.33v-1.28c-1.92.42-2.32-.81-2.32-.81-.31-.8-.77-1.01-.77-1.01-.63-.43.05-.42.05-.42.7.05 1.06.71 1.06.71.62 1.06 1.62.75 2.02.58.06-.45.24-.75.44-.93-1.53-.17-3.14-.76-3.14-3.41 0-.75.27-1.37.71-1.85-.07-.18-.31-.88.07-1.83 0 0 .58-.19 1.9.71a6.6 6.6 0 0 1 3.46 0c1.32-.9 1.9-.71 1.9-.71.38.95.14 1.65.07 1.83.44.48.71 1.1.71 1.85 0 2.66-1.61 3.24-3.15 3.41.25.21.47.63.47 1.28v1.9c0 .18.12.4.48.33A6.9 6.9 0 0 0 12 5.2Z" fill="#fff"/>
  </svg>`;
}

function makeWebLogo() {
  const g = uid("cv-web");
  return `<svg class="brand-logo" viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <linearGradient id="${g}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0A84FF"/>
        <stop offset="100%" stop-color="#32ADE6"/>
      </linearGradient>
    </defs>
    <circle cx="12" cy="12" r="11" fill="url(#${g})"/>
    <circle cx="12" cy="12" r="6.8" fill="none" stroke="#fff" stroke-width="1.35"/>
    <ellipse cx="12" cy="12" rx="3.1" ry="6.8" fill="none" stroke="#fff" stroke-width="1.25"/>
    <line x1="5.4" y1="12" x2="18.6" y2="12" stroke="#fff" stroke-width="1.25"/>
  </svg>`;
}

export const icons = {
  link: `<svg ${SVG_BASE}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  clipboard: `<svg ${SVG_BASE}><rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`,
  download: `<svg ${SVG_BASE}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`,
  sun: `<svg ${SVG_BASE}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
  moon: `<svg ${SVG_BASE}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
  x: `<svg ${SVG_BASE}><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  check: `<svg ${SVG_BASE}><polyline points="20 6 9 17 4 12"/></svg>`,
  copy: `<svg ${SVG_BASE}><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  star: `<svg ${SVG_BASE}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  starFilled: `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  image: `<svg ${SVG_BASE}><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>`,
  music: `<svg ${SVG_BASE}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  scissors: `<svg ${SVG_BASE}><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" x2="8.12" y1="4" y2="15.88"/><line x1="14.47" x2="20" y1="14.48" y2="20"/><line x1="8.12" x2="12" y1="8.12" y2="12"/></svg>`,
  sparkles: `<svg ${SVG_BASE}><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>`,
  film: `<svg ${SVG_BASE}><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4"/></svg>`,
  subtitles: `<svg ${SVG_BASE}><rect width="20" height="14" x="2" y="5" rx="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/></svg>`,
  layers: `<svg ${SVG_BASE}><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/></svg>`,
  clock: `<svg ${SVG_BASE}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  bookmark: `<svg ${SVG_BASE}><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>`,
  globe: `<svg ${SVG_BASE}><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>`,
  info: `<svg ${SVG_BASE}><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>`,
  alert: `<svg ${SVG_BASE}><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>`,
  trash: `<svg ${SVG_BASE}><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
  search: `<svg ${SVG_BASE}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  grid: `<svg ${SVG_BASE}><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>`,
  list: `<svg ${SVG_BASE}><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>`,
  external: `<svg ${SVG_BASE}><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
  mail: `<svg ${SVG_BASE}><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`,
  user: `<svg ${SVG_BASE}><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
  heart: `<svg ${SVG_BASE}><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
  refresh: `<svg ${SVG_BASE}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`,
  upload: `<svg ${SVG_BASE}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>`,
  folder: `<svg ${SVG_BASE}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
  hash: `<svg ${SVG_BASE}><line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/></svg>`,
  get instagram() { return makeInstagramLogo(); },
  get youtube() { return makeYouTubeLogo(); },
  get facebook() { return makeFacebookLogo(); },
  get xSocial() { return makeXLogo(); },
  get snapchat() { return makeSnapchatLogo(); },
  get tiktok() { return makeTikTokLogo(); },
  get pinterest() { return makePinterestLogo(); },
  get reddit() { return makeRedditLogo(); },
  get threads() { return makeThreadsLogo(); },
  get twitch() { return makeTwitchLogo(); },
  get linkedin() { return makeLinkedInLogo(); },
  get telegram() { return makeTelegramLogo(); },
  get github() { return makeGitHubLogo(); },
  get webBrand() { return makeWebLogo(); },
};

export function platformIcon(id) {
  const map = {
    instagram: makeInstagramLogo,
    youtube: makeYouTubeLogo,
    facebook: makeFacebookLogo,
    x: makeXLogo,
    twitter: makeXLogo,
    snapchat: makeSnapchatLogo,
    tiktok: makeTikTokLogo,
    pinterest: makePinterestLogo,
    reddit: makeRedditLogo,
    threads: makeThreadsLogo,
    twitch: makeTwitchLogo,
    linkedin: makeLinkedInLogo,
    telegram: makeTelegramLogo,
    github: makeGitHubLogo,
    web: makeWebLogo,
  };
  return (map[id] || makeWebLogo)();
}
