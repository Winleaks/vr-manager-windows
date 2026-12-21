// Only the Electron main process embeds the fonts. This module loads once, on first PDF.
const fonts = await window.desktopApi.system.getPdfFonts();
export const { arialNormalBase64, arialBoldBase64 } = fonts;
