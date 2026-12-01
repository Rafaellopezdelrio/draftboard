// A champion splash faded into the right side of a card (home and profile
// rank cards). The card needs `relative overflow-hidden`, and its content
// `relative` so it sits above the picture.

export function SplashFade({ url, champId }: { url: string; champId?: string }) {
  const mask = "linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.55) 35%, #000 75%)";
  return (
    <>
      <div
        aria-hidden="true"
        data-splash={champId}
        className="absolute inset-y-0 right-0 w-[60%] pointer-events-none"
        style={{
          backgroundImage: `url(${url})`,
          backgroundSize: "cover",
          backgroundPosition: "center 20%",
          opacity: 0.5,
          filter: "saturate(0.95) brightness(0.8)",
          maskImage: mask,
          WebkitMaskImage: mask,
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{ background: "linear-gradient(180deg, transparent 55%, var(--surface-1) 100%)" }}
      />
    </>
  );
}
