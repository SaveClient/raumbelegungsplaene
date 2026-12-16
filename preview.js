"use strict";

const displayFrame = document.getElementById("display-frame");
const displayWidth = document.getElementById("display-width");
const displayHeight = document.getElementById("display-height");
const displayInch = document.getElementById("display-inch");
const showStatus = document.getElementById("show-status");
const showGray = document.getElementById("show-gray");
const pixelAccurate = document.getElementById("pixel-accurate");
const sizeAccurate = document.getElementById("size-accurate");
const sizeCalibration = document.getElementById("size-calibration");
const reference = document.getElementById("reference-length");
const mmFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

reference.valueAsNumber = 30 / 25.4 * 96;

function updatePreview() {
  sizeCalibration.hidden = !sizeAccurate.checked;
  displayFrame.classList.toggle("is-monochrome", !showGray.checked);
  document.getElementById("status-grid").hidden = !showStatus.checked;
  if (![displayWidth, displayHeight, displayInch].every(input => input.validity.valid)) return;
  const width = displayWidth.valueAsNumber;
  const height = displayHeight.valueAsNumber;
  const diagonal = displayInch.valueAsNumber * 25.4;
  const mmPerPixel = diagonal / Math.hypot(width, height);
  const referencePx = reference.valueAsNumber;
  const scale = sizeAccurate.checked
    ? mmPerPixel * referencePx / 30
    : 1 / (window.devicePixelRatio * (window.visualViewport?.scale ?? 1));

  displayFrame.style.setProperty("--display-width", width + "px");
  displayFrame.style.setProperty("--display-height", height + "px");
  displayFrame.style.setProperty("--display-scale", scale);
  reference.parentElement.style.setProperty("--reference-length", referencePx + "px");
  document.getElementById("physical-size").textContent =
    mmFormat.format(width * mmPerPixel) + " × " + mmFormat.format(height * mmPerPixel) + " mm";
}

for (const input of [displayWidth, displayHeight, displayInch, showStatus, showGray, pixelAccurate, sizeAccurate]) {
  input.addEventListener("input", updatePreview);
}

reference.addEventListener("input", () => {
  reference.parentElement.style.setProperty("--reference-length", reference.value + "px");
});
reference.addEventListener("change", updatePreview);
window.addEventListener("resize", updatePreview);
window.visualViewport?.addEventListener("resize", updatePreview);
updatePreview();
