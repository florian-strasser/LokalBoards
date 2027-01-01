/**
 * How big a file on a card may be. The server refuses anything bigger, and the
 * app says so before it sends the file, rather than after.
 */
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

// A picture the app shows itself: one in a text, a board's or somebody's own.
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
