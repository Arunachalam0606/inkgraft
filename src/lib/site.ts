/** Link to the source repository, set at build time with VITE_REPO_URL. Unset hides the link. */
export const REPO_URL: string | undefined = import.meta.env.VITE_REPO_URL || undefined;
