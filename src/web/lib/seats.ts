export type Role = "you" | "nextOpponent" | "partner" | "previousOpponent";

const ROLES: Role[] = ["you", "nextOpponent", "partner", "previousOpponent"];

/** A seat's role seen from the player's chair. Play goes 0, 1, 2, 3: the next seat is the next opponent. */
export function roleOf(seat: number, me: number): Role {
  return ROLES[(seat - me + 4) % 4];
}

export function seatOf(role: Role, me: number): number {
  return (me + ROLES.indexOf(role)) % 4;
}
