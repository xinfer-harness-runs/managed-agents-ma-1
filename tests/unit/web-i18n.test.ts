import { describe, it, expect } from "vitest";
import { cardName, cardsLeftText, placeText, roleName, levelsText, t, cardFace } from "../../src/web/lib/i18n.js";
import { roleOf } from "../../src/web/lib/seats.js";

describe("card names (section 4.5)", () => {
  it("names cards in English", () => {
    expect(cardName("QS", "en")).toBe("queen of spades");
    expect(cardName("10H", "en")).toBe("10 of hearts");
    expect(cardName("AD", "en")).toBe("ace of diamonds");
    expect(cardName("2C", "en")).toBe("2 of clubs");
    expect(cardName("JS", "en")).toBe("jack of spades");
    expect(cardName("KH", "en")).toBe("king of hearts");
    expect(cardName("SJ", "en")).toBe("small joker");
    expect(cardName("BJ", "en")).toBe("big joker");
  });

  it("names cards in Chinese: the suit, then the rank as in card codes", () => {
    expect(cardName("QS", "zh")).toBe("黑桃Q");
    expect(cardName("10H", "zh")).toBe("红桃10");
    expect(cardName("2C", "zh")).toBe("梅花2");
    expect(cardName("AD", "zh")).toBe("方块A");
    expect(cardName("SJ", "zh")).toBe("小王");
    expect(cardName("BJ", "zh")).toBe("大王");
  });

  it("gives each face its rank and suit as text; jokers show JOKER and a star", () => {
    expect(cardFace("10H")).toEqual({ rank: "10", suit: "♥", red: true, joker: false });
    expect(cardFace("QS")).toEqual({ rank: "Q", suit: "♠", red: false, joker: false });
    expect(cardFace("AD")).toEqual({ rank: "A", suit: "♦", red: true, joker: false });
    expect(cardFace("3C")).toEqual({ rank: "3", suit: "♣", red: false, joker: false });
    expect(cardFace("SJ")).toEqual({ rank: "JOKER", suit: "★", red: false, joker: true });
    expect(cardFace("BJ")).toEqual({ rank: "JOKER", suit: "★", red: true, joker: true });
  });
});

describe("texts", () => {
  it("cards left", () => {
    expect(cardsLeftText(27, "en")).toBe("27 cards");
    expect(cardsLeftText(1, "en")).toBe("1 card");
    expect(cardsLeftText(0, "en")).toBe("0 cards");
    expect(cardsLeftText(27, "zh")).toBe("27张");
    expect(cardsLeftText(1, "zh")).toBe("1张");
  });

  it("places", () => {
    expect([0, 1, 2, 3].map((i) => placeText(i, "en"))).toEqual(["1st", "2nd", "3rd", "4th"]);
    expect([0, 1, 2, 3].map((i) => placeText(i, "zh"))).toEqual(["头游", "二游", "三游", "末游"]);
  });

  it("seat roles", () => {
    expect(roleName("you", "en")).toBe("you");
    expect(roleName("nextOpponent", "en")).toBe("next opponent");
    expect(roleName("partner", "zh")).toBe("对家");
    expect(roleName("previousOpponent", "zh")).toBe("上家");
    expect(roleName("nextOpponent", "zh")).toBe("下家");
    expect(roleName("you", "zh")).toBe("我");
  });

  it("levels", () => {
    expect(levelsText("2", "5", "en")).toBe("Your team: 2. Other team: 5.");
    expect(levelsText("2", "5", "zh")).toBe("我方：2。对方：5。");
  });

  it("has every English text in Chinese too", () => {
    expect(t("en", "play")).toBe("Play");
    expect(t("zh", "play")).toBe("出牌");
    expect(t("zh", "pass")).toBe("过");
    expect(t("zh", "hint")).toBe("提示");
    expect(t("en", "langButton")).toBe("中文");
    expect(t("zh", "langButton")).toBe("English");
  });
});

describe("where the seats sit (R21)", () => {
  it("names each seat from the player's chair", () => {
    expect(roleOf(0, 0)).toBe("you");
    expect(roleOf(1, 0)).toBe("nextOpponent");
    expect(roleOf(2, 0)).toBe("partner");
    expect(roleOf(3, 0)).toBe("previousOpponent");
    expect(roleOf(0, 3)).toBe("nextOpponent");
    expect(roleOf(2, 3)).toBe("previousOpponent");
  });
});
