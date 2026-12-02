// Plays animated images in its block, one after another: each loops on its own and
// the next one comes in every 20 seconds (props.every, in seconds). Default list:
// backgrounds/aespa/1.webp … 5.webp (aespa GIFs from GIPHY, converted with ffmpeg).
// props.src plays a single image instead.
import { View, div, image } from "gpui-kit";
import { props, theme } from "herdr";

const DEFAULT = [1, 2, 3, 4, 5].map((n) => `backgrounds/aespa/${n}.webp`);

export default class Loop extends View {
  init(_props, cx) {
    this.i = 0;
    const list = this.list();
    if (list.length > 1) {
      cx.timer.every((props()?.every ?? 20) * 1000, (cx) => { this.i = (this.i + 1) % this.list().length; cx.notify(); });
    }
  }

  list() {
    const p = props() ?? {};
    return p.src ? [p.src] : p.srcs ?? DEFAULT;
  }

  render() {
    const list = this.list();
    const src = list[this.i % list.length];
    return div().id("loop").size_full().overflow_hidden().bg(theme().chrome).flex().items_center().justify_center()
      .child(image(src).size_full());
  }
}
