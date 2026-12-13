import { describe, it, expect } from "vitest";
import { places, tableCards, receivedCard, tributeStatus, warningText, allowedCards, turnText, beforeFirstPlay } from "../../src/web/lib/table.js";
import type { StateMsg } from "../../src/web/lib/types.js";

function state(over: Partial<StateMsg>): StateMsg {
  return {
    type: "state", tableId: "t1", matchId: "m1", seat: 0, hand: [], phase: "play", pending: [0], turn: 0,
    levels: ["2", "2"], handLevel: "2", trick: { leader: 0, top: null }, lastPlays: [null, null, null, null],
    finished: [], cardsLeft: [27, 27, 27, 27], winner: null, lastFinished: null, tribute: null, timeout: null,
    handNumber: 1, plays: 0, clockSeconds: 30, clockMsLeft: 30000, timeoutSeq: 0, version: 1, names: [null, null, null, null],
    kinds: ["open", "bot", "bot", "bot"], topReading: null,
    ...over,
  };
}

describe("places (R22)", () => {
  it("shows the previous hand's places until the first play of the next hand", () => {
    const s = state({ phase: "tribute", handNumber: 2, lastFinished: [2, 0, 1, 3] });
    expect(places(s)).toEqual([1, 2, 0, 3]);
    expect(places({ ...s, phase: "play", plays: 0 })).toEqual([1, 2, 0, 3]);
    expect(places({ ...s, phase: "play", plays: 1 })).toEqual([null, null, null, null]);
  });

  it("shows a seat's place in this hand from the time it finishes", () => {
    expect(places(state({ plays: 30, finished: [3] }))).toEqual([null, null, null, 0]);
    expect(places(state({ phase: "handOver", finished: [3, 1, 0, 2] }))).toEqual([2, 1, 3, 0]);
  });

  it("knows when the first play hasn't come yet", () => {
    expect(beforeFirstPlay(state({ phase: "returnTribute" }))).toBe(true);
    expect(beforeFirstPlay(state({ phase: "play", plays: 1 }))).toBe(false);
    expect(beforeFirstPlay(state({ phase: "handOver" }))).toBe(false);
  });
});

describe("tribute cards on the table (R22)", () => {
  const tribute = {
    givers: [3], refused: false, exchanges: [{ from: 3, to: 0, card: "BJ", returned: "9C" }],
  };

  it("shows the tribute card at the giver and the returned card at the receiver until the first play", () => {
    const s = state({ phase: "play", handNumber: 2, lastFinished: [0, 1, 2, 3], tribute });
    expect(tableCards(s)).toEqual([
      { returned: "9C" }, {}, {}, { gave: "BJ" },
    ]);
    expect(tableCards({ ...s, plays: 1 })).toEqual([{}, {}, {}, {}]);
  });

  it("marks the card the player got", () => {
    const s = state({ phase: "play", handNumber: 2, lastFinished: [0, 1, 2, 3], tribute });
    expect(receivedCard(s)).toBe("BJ");
    expect(receivedCard({ ...s, seat: 3 })).toBe("9C");
    expect(receivedCard({ ...s, seat: 1 })).toBeNull();
    expect(receivedCard({ ...s, plays: 2 })).toBeNull();
  });
});

describe("the status \"tribute\" (R22)", () => {
  it("names who gave whom what, and the card returned", () => {
    const s = state({
      phase: "play", handNumber: 2, lastFinished: [0, 1, 2, 3],
      tribute: { givers: [3], refused: false, exchanges: [{ from: 3, to: 0, card: "BJ", returned: "9C" }] },
    });
    expect(tributeStatus(s, "en")).toBe("Previous opponent gave you the big joker. You returned the 9 of clubs.");
    expect(tributeStatus({ ...s, seat: 1 }, "en")).toBe(
      "Partner gave previous opponent the big joker. Previous opponent returned the 9 of clubs.",
    );
    expect(tributeStatus(s, "zh")).toBe("上家给你进贡了大王。你还贡了梅花9。");
  });

  it("says which cards may go while the player has to give or return one", () => {
    const giving = state({
      phase: "tribute", pending: [0], handNumber: 2, lastFinished: [3, 1, 2, 0], hand: ["3S", "BJ"],
      tribute: { givers: [0], refused: false, exchanges: [] },
    });
    expect(tributeStatus(giving, "en")).toBe("You give a card to previous opponent. Give your highest card.");
    expect(tributeStatus(giving, "zh")).toContain("请进贡你最大的牌");
    const returning = state({
      phase: "returnTribute", pending: [0], handNumber: 2, lastFinished: [0, 1, 2, 3], hand: ["3S", "BJ"],
      tribute: { givers: [3], refused: false, exchanges: [{ from: 3, to: 0, card: "BJ", returned: null }] },
    });
    expect(tributeStatus(returning, "en")).toBe("Previous opponent gave you the big joker. Return a card from 2 to 10.");
    expect(tributeStatus({ ...returning, hand: ["QS", "BJ"] }, "en")).toContain("Return your lowest card.");
    expect(tributeStatus({ ...returning, seat: 2, pending: [0] }, "en")).toBe(
      "Next opponent gave partner the big joker. Partner returns a card.",
    );
  });

  it("names both givers in double tribute before the cards are given", () => {
    const s = state({
      seat: 1, phase: "tribute", pending: [1, 3], handNumber: 2, lastFinished: [0, 2, 1, 3], hand: ["4D", "AS"],
      tribute: { givers: [1, 3], refused: false, exchanges: [] },
    });
    expect(tributeStatus(s, "en")).toBe("You and partner give tribute. Give your highest card.");
    expect(tributeStatus({ ...s, seat: 0, pending: [3] }, "en")).toBe("Next opponent and previous opponent give tribute.");
  });

  it("says when tribute is refused", () => {
    const s = state({ handNumber: 2, lastFinished: [0, 1, 2, 3], tribute: { givers: [3], refused: true, exchanges: [] } });
    expect(tributeStatus(s, "en")).toBe("Tribute refused: the givers hold both big jokers.");
    expect(tributeStatus(s, "zh")).toBe("抗贡：进贡方有两张大王。");
  });

  it("is empty in the first hand", () => {
    expect(tributeStatus(state({}), "en")).toBeNull();
  });
});

describe("the cards that may go (R22)", () => {
  it("allows only the highest card when giving and 2 to 10 when returning", () => {
    const giving = state({ phase: "tribute", pending: [0], handLevel: "5", hand: ["5H", "AS", "3C", "AD"] });
    expect(allowedCards(giving)).toEqual(["AS", "AD"]);
    const returning = state({ phase: "returnTribute", pending: [0], hand: ["QS", "10C", "BJ"] });
    expect(allowedCards(returning)).toEqual(["10C"]);
    expect(allowedCards(state({ hand: ["QS"] }))).toBeNull();
    expect(allowedCards({ ...giving, pending: [3] })).toBeNull();
  });
});

describe("the warning when time runs out (R21)", () => {
  it("says what happened", () => {
    const s = state({ seat: 0 });
    expect(warningText({ seat: 1, action: "pass" }, s, "en")).toBe("Time is up: next opponent passed.");
    expect(warningText({ seat: 0, action: "pass" }, s, "en")).toBe("Time is up: you passed.");
    expect(warningText({ seat: 0, action: "wait" }, s, "en")).toBe("Time is up: the table is waiting for you to lead.");
    expect(warningText({ seat: 2, action: "wait" }, s, "en")).toBe("Time is up: the table is waiting for partner to lead.");
    expect(warningText({ seat: 3, action: "tribute" }, s, "en")).toBe("Time is up: previous opponent gave a tribute card.");
    expect(warningText({ seat: 2, action: "returnTribute" }, s, "en")).toBe("Time is up: partner returned a card.");
    expect(warningText({ seat: 1, action: "pass" }, s, "zh")).toMatch(/^时间到/);
    expect(warningText({ seat: 0, action: "wait" }, s, "zh")).toMatch(/^时间到/);
    expect(warningText({ seat: 3, action: "tribute" }, s, "zh")).toMatch(/^时间到/);
    expect(warningText({ seat: 3, action: "returnTribute" }, s, "zh")).toMatch(/^时间到/);
  });
});

describe("the status \"turn\"", () => {
  it("reads Your turn, Hand over or Match over", () => {
    expect(turnText(state({}), "en")).toBe("Your turn");
    expect(turnText(state({ turn: 1, pending: [1] }), "en")).toBe("Next opponent's turn");
    expect(turnText(state({ phase: "handOver", pending: [], turn: null }), "en")).toBe("Hand over");
    expect(turnText(state({ phase: "matchOver", pending: [], turn: null }), "en")).toBe("Match over");
    expect(turnText(state({ phase: "waiting", pending: [], turn: null }), "en")).toBe("Waiting for the deal");
    expect(turnText(state({ phase: "tribute", pending: [0], turn: null }), "en")).toBe("Your turn");
    expect(turnText(state({ phase: "tribute", pending: [1], turn: null }), "en")).toBe("Tribute");
    expect(turnText(state({}), "zh")).toBe("轮到你出牌");
    expect(turnText(state({ phase: "handOver" }), "zh")).toBe("本局结束");
    expect(turnText(state({ phase: "matchOver" }), "zh")).toBe("比赛结束");
    expect(turnText(state({ turn: 2, pending: [2] }), "zh")).toBe("轮到对家");
  });
});
