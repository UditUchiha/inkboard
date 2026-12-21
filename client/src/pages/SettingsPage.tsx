import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { AppHeader } from "../components/AppHeader";
import { VerifyEmailNotice } from "../components/VerifyEmailNotice";
import { APP_NAME } from "../config";
import { ApiTokensSection } from "../features/settings/components/ApiTokensSection";
import { ConnectedAccounts } from "../features/settings/components/ConnectedAccounts";
import { ImageSpaceSection } from "../features/settings/components/ImageSpaceSection";
import { PasswordSection } from "../features/settings/components/PasswordSection";
import { ProfileSection } from "../features/settings/components/ProfileSection";
import { SessionsSection } from "../features/settings/components/SessionsSection";
import { dropConnecting, takeConnecting } from "../features/settings/lib/connecting";
import type { SignedIn } from "../features/settings/types/signedIn";
import { api, errorMessage } from "../lib/api";
import { isProvider, providerLabel, signInErrorMessage } from "../lib/signInErrors";
import { useAuth } from "../providers/AuthProvider";

const SETTINGS_SECTIONS = [
  { id: "profile", label: "Profile", component: ProfileSection },
  { id: "connected-accounts", label: "Connected accounts", component: ConnectedAccounts },
  { id: "password", label: "Password", component: PasswordSection },
  { id: "image-storage", label: "Image space", component: ImageSpaceSection },
  { id: "api-tokens", label: "API tokens", component: ApiTokensSection },
  { id: "sessions", label: "Sessions", component: SessionsSection },
];

export default function SettingsPage() {
  const { user, updateUser } = useAuth() as SignedIn;
  const [params, setParams] = useSearchParams();

  useEffect(() => {
    document.title = `Settings · ${APP_NAME}`;
  }, []);

  // A failed connect returns an error code in the address, never text to show (lib/signInErrors.ts).
  useEffect(() => {
    const error = params.get("error");
    if (!error) return;
    dropConnecting(); // that connection is over, with this message
    toast.error(signInErrorMessage(error, params.get("provider") as string));
    setParams({}, { replace: true });
  }, [params, setParams]);

  // A successful connect brings a note of the account in the fragment, confirmed with this tab's `bind`; cleared first
  // so it's used once.
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const connect = fragment.get("connect");
    const provider = fragment.get("provider") as string;
    if (!connect) {
      // A connection this tab started that didn't come back (login ran out, person went back) mustn't look like it
      // worked; a failed one has its own message above.
      const unfinished = dropConnecting() as string;
      if (isProvider(unfinished)) {
        toast.error(`Connecting ${providerLabel(unfinished)} didn't finish. Try again.`);
      }
      return;
    }
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (!isProvider(provider)) return;
    const bind = takeConnecting(provider);
    if (!bind) {
      toast.error(signInErrorMessage("link-expired", provider));
      return;
    }
    api
      .confirmProviderLink(provider, { connect, bind })
      .then(({ user: fresh }) => {
        updateUser(fresh);
        toast.success(`${providerLabel(provider)} connected`);
      })
      .catch((error: unknown) => toast.error(errorMessage(error)));
  }, [updateUser]);

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto grid max-w-5xl gap-5 px-4 pt-7 pb-20 sm:px-8 md:grid-cols-[12rem_minmax(0,1fr)] md:gap-x-10 md:pt-10">
        <div className="md:col-span-2">
          <h1 className="text-[clamp(2rem,5vw,3rem)] leading-none font-extrabold tracking-[-0.055em]">Settings</h1>
          <p className="mt-2 text-graphite wrap-anywhere">{user.email}</p>
          <VerifyEmailNotice className="mt-4" />
        </div>
        <nav aria-label="Settings sections" className="md:sticky md:top-24 md:self-start">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {SETTINGS_SECTIONS.map(({ id, label }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="block rounded-lg px-3 py-2 text-sm font-medium text-graphite hover:bg-accent-soft hover:text-signal"
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid min-w-0 gap-4">
          {SETTINGS_SECTIONS.map(({ id, component: Component }) => (
            <div key={id} id={id} className="scroll-mt-20">
              <Component />
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
