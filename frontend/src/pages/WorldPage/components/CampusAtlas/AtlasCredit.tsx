// 底图取材自 OpenStreetMap，凡是露出总图的地方都要署名。
export function AtlasCredit() {
  return <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
    title="© OpenStreetMap contributors (ODbL)"
    className="absolute right-1 bottom-1 rounded-[3px] border border-edge/40 bg-panel-solid/90 px-1 py-0.5 text-[10px] leading-4 text-text underline underline-offset-2 hover:bg-panel-solid focus-visible:outline-2 focus-visible:outline-gold">
    © OpenStreetMap contributors
  </a>
}
