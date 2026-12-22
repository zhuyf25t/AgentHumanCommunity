// 走进一个新地方时浮现片刻的地名牌。只在换场景时出现，不拦点击，播完自己隐去。
export function ScenePlate({ name }: { name: string }) {
  return <p role="status" data-testid="scene-plate"
    className="pointer-events-none absolute top-[24%] left-1/2 z-[6] m-0 -translate-x-1/2 animate-[plate_2600ms_ease-in-out_both] rounded-[3px] border-2 border-edge bg-panel-solid px-6 py-2 font-prose text-[22px] leading-8 tracking-[0.18em] whitespace-nowrap text-text shadow-pixel outline-1 -outline-offset-[5px] outline-edge/25 @max-[540px]:text-[18px]">
    <span className="-mr-[0.18em]">{name}</span>
  </p>
}
