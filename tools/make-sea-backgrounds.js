// Makes the weather versions of the sea-window background from one photo.
// Run: osascript -l JavaScript tools/make-sea-backgrounds.js <photo.jpg> <out dir>
// Writes sea-clear.jpg, sea-cloudy.jpg, sea-rain.jpg, sea-snow.jpg, sea-night.jpg.
// Base photo: "Bedroom window view of Seto Inland Sea at dawn" by OKJaguar,
// CC BY-SA 4.0 (Wikimedia Commons). The variants are adaptations under the same license.
ObjC.import("AppKit");
ObjC.import("CoreImage");

function run(argv) {
  const [src, outDir] = argv;
  const ci = $.CIImage.imageWithContentsOfURL($.NSURL.fileURLWithPath(src));
  const ext = ci.extent;
  const W = ext.size.width, H = ext.size.height;

  // Deterministic randomness, so re-running gives the same pictures.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

  function adjusted(sat, bright, contrast) {
    const f = $.CIFilter.filterWithName("CIColorControls");
    f.setValueForKey(ci, "inputImage");
    f.setValueForKey($.NSNumber.numberWithDouble(sat), "inputSaturation");
    f.setValueForKey($.NSNumber.numberWithDouble(bright), "inputBrightness");
    f.setValueForKey($.NSNumber.numberWithDouble(contrast), "inputContrast");
    return f.valueForKey("outputImage");
  }
  const color = (r, g, b, a) => $.NSColor.colorWithSRGBRedGreenBlueAlpha(r / 255, g / 255, b / 255, a);

  function render(name, sat, bright, contrast, paint) {
    const img = $.NSImage.alloc.initWithSize($.NSMakeSize(W, H));
    img.lockFocus;
    const rep = $.NSCIImageRep.imageRepWithCIImage(adjusted(sat, bright, contrast));
    rep.drawInRect($.NSMakeRect(0, 0, W, H));
    if (paint) paint();
    img.unlockFocus;
    const bmp = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);
    const props = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithDouble(0.86), $.NSImageCompressionFactor);
    const data = bmp.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, props);
    data.writeToFileAtomically(`${outDir}/sea-${name}.jpg`, true);
  }
  const wash = (c) => { c.setFill; $.NSRectFillUsingOperation($.NSMakeRect(0, 0, W, H), $.NSCompositingOperationSourceOver); };
  const dot = (x, y, r, c) => { c.setFill; $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(x - r, y - r, 2 * r, 2 * r)).fill; };
  const horizon = H * 0.31; // the far coast, from the bottom

  // Clear: the photo as it is.
  render("clear", 1, 0, 1);

  // Cloudy: washed out, a grey veil.
  render("cloudy", 0.35, -0.04, 0.92, () => wash(color(120, 130, 142, 0.22)));

  // Rain: darker and grey-blue, streaks and drops on the glass.
  render("rain", 0.25, -0.14, 0.9, () => {
    wash(color(70, 85, 105, 0.30));
    for (let i = 0; i < 1400; i++) {
      const x = rnd() * W, y = rnd() * H, len = 18 + rnd() * 46;
      const p = $.NSBezierPath.bezierPath;
      p.moveToPoint($.NSMakePoint(x, y));
      p.lineToPoint($.NSMakePoint(x - len * 0.12, y - len));
      p.setLineWidth(0.8 + rnd() * 1.2);
      color(220, 230, 240, 0.10 + rnd() * 0.16).setStroke;
      p.stroke;
    }
    for (let i = 0; i < 260; i++) dot(rnd() * W, rnd() * H, 1.5 + rnd() * 3.5, color(230, 238, 245, 0.18 + rnd() * 0.18));
  });

  // Snow: cool and bright, flakes of different sizes.
  render("snow", 0.3, 0.02, 0.95, () => {
    wash(color(205, 218, 235, 0.22));
    for (let i = 0; i < 900; i++) {
      const r = rnd() < 0.8 ? 1.4 + rnd() * 2.6 : 4 + rnd() * 4;
      dot(rnd() * W, rnd() * H, r, color(255, 255, 255, 0.45 + rnd() * 0.45));
    }
  });

  // Night: deep blue, a moon with its path on the water, lights on the far coast, a few stars.
  render("night", 0.55, -0.42, 1.05, () => {
    wash(color(8, 18, 45, 0.58));
    for (let i = 0; i < 140; i++) dot(rnd() * W, horizon + 60 + rnd() * (H - horizon - 60), 0.8 + rnd() * 1.4, color(255, 255, 240, 0.35 + rnd() * 0.5));
    const mx = W * 0.78, my = H * 0.76;
    for (let k = 6; k >= 1; k--) dot(mx, my, 26 + k * 18, color(255, 244, 214, 0.035));
    dot(mx, my, 28, color(255, 246, 222, 0.95));
    for (let i = 0; i < 70; i++) {
      const y = horizon - 8 - rnd() * (horizon - 90);
      const w = 30 + rnd() * 110 * (1 - y / horizon + 0.3);
      color(255, 236, 190, 0.10 + rnd() * 0.22).setFill;
      $.NSBezierPath.fillRect($.NSMakeRect(mx - w / 2 + (rnd() - 0.5) * 40, y, w, 2 + rnd() * 2));
    }
    for (let i = 0; i < 55; i++) dot(rnd() * W, horizon + 4 + rnd() * 18, 1 + rnd() * 1.6, color(255, 200, 120, 0.55 + rnd() * 0.4));
  });
  return `made 5 images in ${outDir}`;
}
