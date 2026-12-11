# Decisions

Decisions made while building, newest last. For each: the date, the decision, and the reason.

## 2026-12-11: Rules engine

- **Which reading a lead counts as.** When a led play can be read as two kinds of combination (only possible with two
  wild hearts and two pairs of adjacent ranks, such as 7H 7H 3S 3D 4C 4S at level 7), bombs count first (by R3.3),
  then two consecutive triples, three consecutive pairs, full house, straight, triple, pair and single, and within a
  kind the higher value. Reason: R4.1 says "the highest reading" without an order between kinds; the order of the
  table in section 1.3 is the most natural one, and it makes the play as hard to beat as possible.
- **Which reading a follow counts as.** Among the readings that beat the top, the play counts as the highest one by the
  same order, so a straight flush that also reads as a straight counts as a straight flush. Reason: R4.1 again.
- **The level card in a straight** keeps its usual place (R2.3), and a wild heart may stand for any card in a run,
  including the level card itself.
- **Values.** Ranks are numbers 2..14 (A = 14), the level card is 15 in R2.1's order, and the jokers are 16 and 17. Runs
  are valued by the usual place of their highest card, with the ace as 1 in A-2-3-4-5.
- **Double tribute order in `exchanges`.** The exchange to the 1st finisher comes first, then the one to the 2nd.
  The card given first in a double tribute is not shown in the state until the second card is given, because the
  state message in section 4.2 only lists an exchange once its receiver is known. The page shows a giver's card once
  its exchange appears.
- **Turn clock in the tribute phases.** One clock runs for the whole phase. When it runs out, every seat still pending
  gets the clock's action, one after the other, and each gets its own state message with `timeout`.
- **The returned card when the clock runs out** is the lowest card the player may return by R2.1's order at the hand
  level, so a 2 to 10 that is the level card counts as a level card there.
- **A refused tribute** still lists the givers and `refused: true`, with no exchanges; the previous 1st finisher
  leads at once.
