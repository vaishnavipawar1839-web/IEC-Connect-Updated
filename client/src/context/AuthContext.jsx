import { createContext, useContext, useEffect, useState } from "react";
import api, { ensureCsrfToken, resetCsrfToken } from "../api/axios";
import { clearAuthStorage } from "../utils/authStorage";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState("loading"); // loading, authenticated, unauthenticated

  const initAuth = async () => {
    try {
      clearAuthStorage();
      await ensureCsrfToken();
      const res = await api.post("/users/refresh-token");
      setUser(res.data.user);
      setStatus("authenticated");
    } catch (error) {
      console.error("Authentication initialization failed", error.response?.status || "network error");
      clearAuthStorage();
      resetCsrfToken();
      setUser(null);
      setStatus("unauthenticated");
    }
  };

  useEffect(() => {
    void Promise.resolve().then(initAuth);
  }, []);

  const login = async (payload) => {
    await ensureCsrfToken();
    const res = await api.post("/users/login", payload);
    const { user: userData } = res.data;

    setUser(userData);
    setStatus("authenticated");
  };

  const logout = async () => {
    try {
      await api.post("/users/logout");
    } catch (error) {
      console.error("Logout request failed", error.response?.status || "network error");
      return false;
    }
    clearAuthStorage();
    resetCsrfToken();
    setUser(null);
    setStatus("unauthenticated");
    return true;
  };

  const value = {
    user,
    userRole: user?.role,
    userName: user?.name,
    isAuthenticated: status === "authenticated",
    status,
    login,
    logout,
    refreshAuth: initAuth
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};