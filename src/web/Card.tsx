import { cardFace } from "./lib/i18n.js";

/** A card's face: its rank and suit as text. A joker shows "JOKER" and its star (R26). */
export function CardFace({ code }: { code: string }) {
  const f = cardFace(code);
  const colour = f.red ? "red" : "black";
  if (f.joker) {
    return (
      <span className={"face joker " + colour} aria-hidden="true">
        <span className="star">{f.suit}</span>
        <span className="joker-word">
          {f.rank.split("").map((ch, i) => (
            <span key={i}>{ch}</span>
          ))}
        </span>
      </span>
    );
  }
  return (
    <span className={"face " + colour} aria-hidden="true">
      <span className="corner">
        <span className="rank">{f.rank}</span>
        <span className="suit">{f.suit}</span>
      </span>
      <span className="pip">{f.suit}</span>
    </span>
  );
}
