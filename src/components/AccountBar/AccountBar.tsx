import { useState, useEffect } from "preact/hooks";
import {
  signInWithGitHub,
  signOut,
  getCurrentSession,
  completeGitHubSignIn,
  type UserSession,
} from "../../requests";
import "./styles.css";

import { useT } from "../../translate";
import { LogOut } from "lucide-react";
import github from "/images/github-tile.webp";
import { Button } from "@mcbalaam/razdor-ui"

interface AuthButtonsProps {
  onLoginSuccess?: () => void;
  onLoginError?: (errorMessage: string) => void;
  onLogoutSuccess?: () => void;
  onLogoutError?: (errorMessage: string) => void;
}

function AuthButtons({
  onLoginSuccess,
  onLoginError,
  onLogoutSuccess,
  onLogoutError,
}: AuthButtonsProps) {
  const t = useT();
  const [isLoading, setIsLoading] = useState(false);
  const [user, setUser] = useState<UserSession | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      let signedIn = false;
      try {
        signedIn = await completeGitHubSignIn();
      } catch (error) {
        if (active) onLoginError?.(error instanceof Error ? error.message : "Failed to sign in with GitHub");
      }
      const session = await getCurrentSession();
      if (!active) return;
      setUser(session);
      setAuthChecked(true);
      if (signedIn && session) onLoginSuccess?.();
    };
    void initialize();
    return () => { active = false; };
  }, []);

  const handleGitHubLogin = async () => {
    setIsLoading(true);
    try {
      await signInWithGitHub();
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : "Failed to sign in with GitHub";
      if (onLoginError) {
        onLoginError(errorMessage);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogout = async () => {
    setIsLoading(true);
    try {
      await signOut();
      setUser(null);
      onLogoutSuccess?.();
    } catch (err) {
      console.error("Logout failed:", err);
      const errorMessage =
        err instanceof Error ? err.message : t("auth.logoutError");
      if (onLogoutError) {
        onLogoutError(errorMessage);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const getUserDisplayName = () => {
    if (!user) return "";
    return user.github_username || "User";
  };

  if (!authChecked) {
    return <p>{t("auth.inProgress")}</p>;
  }

  if (user) {
    return (
      <div className="user-info">
        <img src={user.github_avatar} className="user-avatar" />
        <div className="user-profile-stack">
          <p className="username">{getUserDisplayName()}</p>
          <p className="about">{t("auth.authViaGitHub")}</p>
        </div>
        <Button
          className="logout"
          onClick={handleLogout}
          disabled={isLoading}
          icon={LogOut}
          style={{ paddingLeft: "1em", paddingRight: "1em" }}
        />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
      <Button
        onClick={handleGitHubLogin}
        href={github}
        disabled={isLoading}
        color="contrast"
      >
        {isLoading ? "Connecting..." : t("auth.loginWithGithub")}
      </Button>
      <p style={{ lineHeight: "40px" }}>{t("auth.toLeaveSigns")}</p>
    </div>
  );
};

export default AuthButtons;
