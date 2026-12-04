/** Link a guest opens to view the menu and order for this room (matches the routes in App.tsx). */
export const guestOrderUrl = (roomId: string) => `${window.location.origin}/#/room/${roomId}`;
