import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api from "../../api/axios";
import { toast } from "sonner";
import { Shield, Eye, EyeOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ResetPassword = () => {
    const { token } = useParams();
    const navigate = useNavigate();

    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [tokenStatus, setTokenStatus] = useState("checking");
    const [role, setRole] = useState("");
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        setTokenStatus("checking");
        setError("");

        api.get(`/users/reset-password/${encodeURIComponent(token || "")}`)
            .then((response) => {
                if (!active) return;
                setRole(response.data.role);
                setTokenStatus("valid");
            })
            .catch((requestError) => {
                if (!active) return;
                setError(requestError.response?.data?.message || "This reset link is invalid or has expired.");
                setTokenStatus("invalid");
            });

        return () => {
            active = false;
        };
    }, [token]);

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (password.length < 10) {
            toast.error("Password must be at least 10 characters");
            return;
        }
        if (password !== confirmPassword) {
            toast.error("The passwords do not match");
            return;
        }

        setLoading(true);
        const toastId = toast.loading("Resetting password...");
        try {
            const response = await api.post(
                `/users/reset-password/${encodeURIComponent(token)}`,
                { password }
            );
            toast.success(response.data.message || "Password successfully changed!", { id: toastId });
            navigate("/login", {
                replace: true,
                state: { role: response.data.role || role },
            });
        } catch (requestError) {
            toast.error(requestError.response?.data?.message || "Unable to reset the password", {
                id: toastId,
            });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#f0f4ff] via-[#f8f9fa] to-[#eef2ff] p-4">
            <div className="pointer-events-none fixed inset-0 overflow-hidden -z-10">
                <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-[#ede9ff] opacity-60 blur-3xl animate-pulse" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 rounded-full bg-[#fce8f3] opacity-40 blur-3xl relative" />
            </div>

            <div className="max-w-md w-full pastel-card p-8 space-y-6 z-10">
                <div className="flex items-center gap-3">
                    <div className="bg-gradient-to-br from-[#a78bfa] to-[#8b7cf6] p-2 rounded-xl shadow-md">
                        <Shield className="h-6 w-6 text-white" />
                    </div>
                    <h1 className="text-2xl font-bold text-[#3d3654]">New Password</h1>
                </div>

                <div>
                    <h3 className="text-xl font-bold text-[#3d3654]">Reset Password</h3>
                    <p className="text-sm text-[#7c73a0] mt-1">
                        {tokenStatus === "checking"
                            ? "Checking your secure reset link..."
                            : tokenStatus === "valid"
                                ? "Choose a new password and confirm it below."
                                : "This reset link cannot be used."}
                    </p>
                </div>

                {tokenStatus === "checking" && (
                    <p role="status" className="text-sm text-[#7c73a0]">Validating reset link...</p>
                )}

                {tokenStatus === "invalid" && (
                    <div className="space-y-4">
                        <p role="alert" className="text-sm text-red-700">{error}</p>
                        <Link
                            to="/forgot-password"
                            state={{ role }}
                            className="block text-center text-sm text-[#8b7cf6] hover:text-[#6d5ce8]"
                        >
                            Request a new reset link
                        </Link>
                    </div>
                )}

                {tokenStatus === "valid" && (
                    <form onSubmit={handleSubmit} className="space-y-5">
                        <div className="space-y-1.5">
                            <Label
                                htmlFor="new-password"
                                className="text-xs font-semibold text-[#7c73a0] uppercase tracking-wider"
                            >
                                New Password
                            </Label>
                            <div className="relative">
                                <Input
                                    id="new-password"
                                    type={showPassword ? "text" : "password"}
                                    placeholder="At least 10 characters"
                                    value={password}
                                    minLength={10}
                                    autoComplete="new-password"
                                    onChange={(event) => setPassword(event.target.value)}
                                    required
                                    className="h-11 bg-[#f8f7ff] border-[#e5e1ff] text-[#3d3654] placeholder:text-[#bcb8d8] rounded-xl pr-11"
                                />
                                <button
                                    type="button"
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    onClick={() => setShowPassword((visible) => !visible)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#a09ac0] hover:text-[#8b7cf6]"
                                >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label
                                htmlFor="confirm-password"
                                className="text-xs font-semibold text-[#7c73a0] uppercase tracking-wider"
                            >
                                Confirm New Password
                            </Label>
                            <Input
                                id="confirm-password"
                                type="password"
                                placeholder="Re-enter new password"
                                value={confirmPassword}
                                minLength={10}
                                autoComplete="new-password"
                                onChange={(event) => setConfirmPassword(event.target.value)}
                                required
                                className="h-11 bg-[#f8f7ff] border-[#e5e1ff] text-[#3d3654] placeholder:text-[#bcb8d8] rounded-xl"
                            />
                        </div>

                        <Button
                            type="submit"
                            disabled={loading}
                            className="w-full h-11 bg-gradient-to-r from-[#a78bfa] to-[#8b7cf6] hover:from-[#9b72fb] hover:to-[#7c6de8] text-white font-semibold rounded-xl shadow-sm disabled:opacity-60 transition-all"
                        >
                            {loading ? "Saving..." : "Reset Password"}
                        </Button>
                    </form>
                )}

                <div className="text-center text-sm pt-2">
                    <Link to="/login" className="text-[#8b7cf6] hover:text-[#6d5ce8] transition-colors font-medium">
                        &larr; Back to Login
                    </Link>
                </div>
            </div>
        </div>
    );
};

export default ResetPassword;
