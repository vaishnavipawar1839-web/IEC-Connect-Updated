export const getAuthStorage = () => {
  return localStorage;
};

export const clearAuthStorage = () => {
  try {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    localStorage.removeItem("userRole");
    return true;
  } catch (error) {
    console.warn("Could not clear legacy authentication storage", error.name || "unknown");
    return false;
  }
};