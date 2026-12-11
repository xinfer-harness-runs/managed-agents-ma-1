/** Page navigation, kept apart so tests can watch it. */
export const nav = {
  go(url: string) {
    window.location.assign(url);
  },
};
