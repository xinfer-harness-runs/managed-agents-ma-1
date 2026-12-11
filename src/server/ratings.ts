/** Rounds halves up (R35). */
export const roundHalfUp = (x: number) => Math.floor(x + 0.5);

/** d of R35: `round(32 × (1 − E))`, with `E = 1 / (1 + 10^((R_losers − R_winners) / 400))`. */
export function ratingChange(winners: number, losers: number): number {
  const expected = 1 / (1 + 10 ** ((losers - winners) / 400));
  return roundHalfUp(32 * (1 - expected));
}

export interface RatingChange {
  userId: string;
  before: number;
  after: number;
}

/** The new ratings of a rated match's four seats, in seat order; seats 0 and 2 are team 0. */
export function ratingChanges(seats: { userId: string; rating: number }[], winner: 0 | 1): RatingChange[] {
  const avg = (team: number) => (seats[team].rating + seats[team + 2].rating) / 2;
  const d = ratingChange(avg(winner), avg(1 - winner));
  return seats.map((s, seat) => ({ userId: s.userId, before: s.rating, after: s.rating + (seat % 2 === winner ? d : -d) }));
}
