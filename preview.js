"use strict";

const displayFrame = document.getElementById("display-frame");
const displayStage = document.getElementById("display-stage");
const displayWidth = document.getElementById("display-width");
const displayHeight = document.getElementById("display-height");
const displayInch = document.getElementById("display-inch");
const showStatus = document.getElementById("show-status");
const showGray = document.getElementById("show-gray");
const actualSize = document.getElementById("actual-size");
const reference = document.getElementById("reference-length");
const mmFormat = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

reference.valueAsNumber = 30 / 25.4 * 96;

function updatePreview() {
  if (![displayWidth, displayHeight, displayInch].every(input => input.validity.valid)) return;
  const width = displayWidth.valueAsNumber;
  const height = displayHeight.valueAsNumber;
  const diagonal = displayInch.valueAsNumber * 25.4;
  const mmPerPixel = diagonal / Math.hypot(width, height);
  const referencePx = reference.valueAsNumber;
  const scale = actualSize.checked
    ? mmPerPixel * referencePx / 30
    : Math.min(1, (displayStage.clientWidth - 4) / width);

  displayFrame.style.setProperty("--display-width", width + "px");
  displayFrame.style.setProperty("--display-height", height + "px");
  displayFrame.style.setProperty("--display-scale", Math.max(scale, 0.01));
  reference.parentElement.style.setProperty("--reference-length", referencePx + "px");
  displayFrame.classList.toggle("is-monochrome", !showGray.checked);
  document.getElementById("status-grid").hidden = !showStatus.checked;
  document.getElementById("physical-size").textContent =
    mmFormat.format(width * mmPerPixel) + " × " + mmFormat.format(height * mmPerPixel) + " mm";
}

for (const input of [displayWidth, displayHeight, displayInch, showStatus, showGray, actualSize]) {
  input.addEventListener("input", updatePreview);
}

reference.addEventListener("input", () => {
  reference.parentElement.style.setProperty("--reference-length", reference.value + "px");
});
reference.addEventListener("change", () => {
  actualSize.checked = true;
  updatePreview();
});
new ResizeObserver(updatePreview).observe(displayStage);
updatePreview();
