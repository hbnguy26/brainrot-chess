// Which site this build is for. `npm run build:crazygames` sets VITE_TARGET=crazygames.
// CrazyGames runs the game in an iframe on its own domain: a link to that iframe would not open
// for a friend, and the portal does not allow links out to other sites, so sharing links is hidden.
export const ON_CRAZYGAMES = import.meta.env.VITE_TARGET === 'crazygames';
