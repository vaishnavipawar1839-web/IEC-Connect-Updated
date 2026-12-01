import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import api from "../../api/axios";
import { toast } from "sonner";
import { Shield } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const RECOVERY_ROLES = [
    { key: "admin", label: "Admin" },
    { key: "scrutiny", label: "Scrutiny" },
    { key: "researcher", label: "Researcher" },
];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_MESSAGE =
    "If an account matches this recovery request, reset instructions will be sent to its registered address.";

const ForgotPassword = () => {
    const location = useLocation();
    const requestedRole = location.state?.role;
    const initialRole = RECOVERY_ROLES.some(({ key }) => key === requestedRole) ? requestedRole : "";
    const initialEmail =
        initialRole === "researcher" && typeof location.state?.email === "string"
            ? location.state.email.trim()
            : "";

    const [role, setRole] = useState(initialRole);
    const [email, setEmail] = useState(initialEmail);
    const [maskedEmail, setMaskedEmail] = useState("");
    const [step, setStep] = useState(initialRole ? (initialRole === "researcher" ? "email" : "loading") : "role");
    const [loading, setLoading] = useState(false);
    const [requestSubmitted, setRequestSubmitted] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (!role || role === "researcher") return undefined;

        let active = true;
        setLoading(true);
        setError("");
        setMaskedEmail("");
        setStep("loading");

        api.post("/users/forgot-password", { role, action: "preview" })
            .then((response) => {
                if (!active) return;
                if (!response.data.maskedEmail) {
                    setError("We couldn't load a unique recovery destination. Contact an administrator.");
                    setStep("unavailable");
                    return;
                }
                setMaskedEmail(response.data.maskedEmail);
                setStep("confirm");
            })
            .catch(() => {
                if (!active) return;
                setError("We couldn't load the recovery destination. Please try again later.");
                setStep("unavailable");
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [role]);

    const selectRole = (selectedRole) => {
        setRole(selectedRole);
        setEmail("");
        setMaskedEmail("");
        setRequestSubmitted(false);
        setError("");
        setStep(selectedRole === "researcher" ? "email" : "loading");
    };

    const handleResearcherLookup = async (event) => {
        event.preventDefault();
        const normalizedEmail = email.trim().toLowerCase();
        if (!EMAIL_PATTERN.test(normalizedEmail)) {
            toast.error("Enter a valid email address");
            return;
        }

        setLoading(true);
        setError("");
        try {
            const response = await api.post("/users/forgot-password", {
                role: "researcher",
                action: "preview",
                email: normalizedEmail,
            });
            setEmail(normalizedEmail);
            setMaskedEmail(response.data.maskedEmail || "");
            setStep("confirm");
        } catch (requestError) {
            if (requestError.response?.status === 429) {
                setError(
                    requestError.response.data?.message ||
                    "Too many recovery checks. Please wait before trying again."
                );
            } else {
                setError("We couldn't check that address right now. Please try again later.");
            }
        } finally {
            setLoading(false);
        }
    };

    const handleSend = async () => {
        setLoading(true);
        const toastId = toast.loading("Submitting reset request...");
        try {
            const payload = { role, action: "send" };
            if (role === "researcher") payload.email = email;
            const response = await api.post("/users/forgot-password", payload);
            toast.success(response.data.message || GENERIC_MESSAGE, { id: toastId });
            setRequestSubmitted(true);
        } catch (requestError) {
            const message = requestError.response?.status === 429
                ? requestError.response.data?.message || "Too many recovery requests. Please wait before trying again."
                : "We couldn't process the request right now. Please try again later.";
            toast.error(message, {
                id: toastId,
            });
        } finally {
            setLoading(false);
        }
    };

    const roleLabel = RECOVERY_ROLES.find(({ key }) => key === role)?.label;
    const changeRole = () => {
        setRole("");
        setEmail("");
        setMaskedEmail("");
        setRequestSubmitted(false);
        setError("");
        setStep("role");
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#f0f4ff] via-[#f8f9fa] to-[#eef2ff] p-4">
            <div className="pointer-events-none fixed inset-0 overflow-hidden -z-10">
                <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-[#ede9ff] opacity-60 blur-3xl animate-pulse" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 rounded-full bg-[#e0f7f1] opacity-40 blur-3xl relative" />
            </div>

            <div className="max-w-md w-full pastel-card p-8 space-y-6 z-10">
                <div className="flex items-center gap-3">
                    <div className="bg-gradient-to-br from-[#a78bfa] to-[#8b7cf6] p-2 rounded-xl shadow-md">
                        <Shield className="h-6 w-6 text-white" />
                    </div>
                    <h1 className="text-2xl font-bold text-[#3d3654]">Account Recovery</h1>
                </div>

                <div>
                    <h3 className="text-xl font-bold text-[#3d3654]">
                        {roleLabel ? `${roleLabel} Password Recovery` : "Forgot Password"}
                    </h3>
                    <p className="text-sm text-[#7c73a0] mt-1">
                        {role === "researcher"
                            ? "Enter the email used to register. If it matches a Researcher account, the link will go to that account's registered email."
                            : role
                                ? "The reset link will be sent only to the registered email for this role."
                                : "Select the account type you need help recovering."}
                    </p>
                </div>

                {step === "role" && (
                    <div className="space-y-3">
                        {RECOVERY_ROLES.map(({ key, label }) => (
                            <Button
                                key={key}
                                type="button"
                                variant="outline"
                                onClick={() => selectRole(key)}
                                className="w-full h-11 rounded-xl"
                            >
                                {label}
                            </Button>
                        ))}
                    </div>
                )}

                {role === "researcher" && step === "email" && (
                    <form onSubmit={handleResearcherLookup} className="space-y-5">
                        <div className="space-y-1.5">
                            <Label
                                htmlFor="recovery-email"
                                className="text-xs font-semibold text-[#7c73a0] uppercase tracking-wider"
                            >
                                Researcher email
                            </Label>
                            <Input
                                id="recovery-email"
                                type="email"
                                autoComplete="email"
                                placeholder="you@example.com"
                                value={email}
                                onChange={(event) => setEmail(event.target.value)}
                                required
                                className="h-11 bg-[#f8f7ff] border-[#e5e1ff] text-[#3d3654] placeholder:text-[#bcb8d8] focus-visible:ring-[#c4b8ff] focus-visible:ring-2 focus-visible:border-[#a78bfa] rounded-xl"
                            />
                        </div>
                        <Button
                            type="submit"
                            disabled={loading}
                            className="w-full h-11 bg-gradient-to-r from-[#a78bfa] to-[#8b7cf6] text-white font-semibold rounded-xl disabled:opacity-60"
                        >
                            {loading ? "Checking..." : "Continue"}
                        </Button>
                    </form>
                )}

                {step === "loading" && (
                    <p role="status" className="text-sm text-[#7c73a0]">
                        Loading registered recovery destination...
                    </p>
                )}

                {step === "unavailable" && (
                    <div className="space-y-4">
                        <p role="alert" className="text-sm text-red-700">{error}</p>
                        <Button type="button" variant="outline" onClick={changeRole} className="w-full rounded-xl">
                            Choose a different role
                        </Button>
                    </div>
                )}

                {step === "confirm" && (
                    <div className="space-y-5">
                        <div className="rounded-xl border border-[#e5e1ff] bg-[#f8f7ff] p-4">
                            <p className="text-xs font-semibold text-[#7c73a0] uppercase tracking-wider">
                                {role === "researcher" ? "Masked destination" : "Registered email"}
                            </p>
                            <p className="mt-2 text-base font-semibold text-[#3d3654]" aria-label="Masked email address">
                                {maskedEmail}
                            </p>
                        </div>

                        {requestSubmitted ? (
                            <>
                                <p role="status" className="text-sm text-[#7c73a0]">
                                    {GENERIC_MESSAGE} If you do not receive an email, contact an administrator.
                                </p>
                                <Button type="button" variant="outline" onClick={changeRole} className="w-full rounded-xl">
                                    Start another recovery request
                                </Button>
                            </>
                        ) : (
                            <div className="space-y-3">
                                <Button
                                    type="button"
                                    onClick={handleSend}
                                    disabled={loading || !maskedEmail}
                                    className="w-full h-11 bg-gradient-to-r from-[#a78bfa] to-[#8b7cf6] hover:from-[#9b72fb] hover:to-[#7c6de8] text-white font-semibold rounded-xl disabled:opacity-60"
                                >
                                    {loading ? "Sending..." : "Send Reset Password Link"}
                                </Button>
                                {role === "researcher" && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        onClick={() => setStep("email")}
                                        className="w-full text-[#7c73a0]"
                                    >
                                        Edit email address
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {error && step !== "unavailable" && (
                    <p role="alert" className="text-sm text-red-700">{error}</p>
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

export default ForgotPassword;
