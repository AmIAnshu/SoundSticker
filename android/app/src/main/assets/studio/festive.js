// SoundSticker — seasonal holiday helpers (loaded before studio.js).
(() => {
  // Holiday look runs from Dec 1 through Jan 6 (Epiphany), in the device's local time.
  function isFestiveSeason(date) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const month = d.getMonth(); // 0 = Jan, 11 = Dec
    return month === 11 || (month === 0 && d.getDate() <= 6);
  }

  window.SoundStickerFestive = { isFestiveSeason };
})();
