// Tabs over the left "tree" stack: Files (jayson-files), Source Control (jayson-git), History (jayson-history).
// The changed-file count comes from jayson-git through shared("jayson-git.count").
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, theme, shared } from "herdr";

const STACK = "tree";
const TABS = [
  { id: "tree-files", label: "Files" },
  { id: "tree-git", label: "Source Control", badge: true },
  { id: "tree-history", label: "History" },
];

function find(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}

export default class SideTabs extends View {
  render() {
    const t = theme();
    const stack = find(layout(), STACK);
    const active = stack?.active ?? TABS[0].id;
    const count = Number(shared("jayson-git.count") ?? 0) || 0;
    return h_flex().id("sidetabs").size_full().px(8).gap(4).items_center().bg(t.background).border_b(1).border_color(t.border).text_size(13)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .children(TABS.map((tab) => {
        const on = tab.id === active;
        return h_flex().id(`sidetab-${tab.id}`).h(26).px(8).gap(5).items_center().rounded(7).cursor_pointer()
          .bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.muted)
          .when(!on, (e) => e.hover((s) => s.bg(t.hover).text_color(t.foreground)))
          .on_click(() => run("layout.select", { stack: STACK, child: tab.id }))
          .child(div().when(on, (e) => e.font_semibold()).child(tab.label))
          .when(Boolean(tab.badge) && count > 0, (e) => e.child(
            div().px(6).h(16).flex().items_center().rounded(8).bg(t.accent).text_color(t.accent_foreground).text_size(10).font_semibold()
              .child(count > 999 ? "999+" : String(count))));
      }));
  }
}
