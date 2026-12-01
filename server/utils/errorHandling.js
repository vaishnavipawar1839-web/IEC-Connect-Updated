export const publicErrorMessage = (_error, fallback) => fallback;

export const logServerError = (context, error) => {
  const name = typeof error?.name === "string" ? error.name : "Error";
  const code = typeof error?.code === "string" || typeof error?.code === "number"
    ? error.code
    : "unknown";
  console.error(`${context}:`, name, code);
};
