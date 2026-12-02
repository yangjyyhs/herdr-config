// Plays an animated image (default: the aespa intro loop) filling its block.
// Clip: "5 Facts To Get To Know aespa" by Warner Music New Zealand, CC BY 3.0 (Wikimedia Commons).
import { View, div, image } from "gpui-kit";
import { props, theme } from "herdr";
export default class Loop extends View {
  render() {
    const src = props()?.src ?? "backgrounds/aespa-loop.webp";
    return div().size_full().overflow_hidden().bg(theme().chrome).flex().items_center().justify_center()
      .child(image(src).size_full());
  }
}
