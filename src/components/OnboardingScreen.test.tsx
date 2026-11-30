import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "~src/components/ui/tooltip"
import {
  apiForgotPassword,
  apiGetSignInOptions,
  apiRegister,
  apiResendVerification
} from "~src/services/api"
import { OAUTH_PENDING_KEY } from "~src/services/oauthLogin"
import { useAuthStore } from "~src/store/useAuthStore"
import { useSavedSpacesStore } from "~src/store/useSavedSpacesStore"
import { useSettingsStore } from "~src/store/useSettingsStore"
import { useSyncConflict } from "~src/store/useSyncConflict"
import { serverError } from "~src/test/serverError"
import { stubResizeObserver } from "~src/test/stubResizeObserver"
import type { SavedSpace } from "~src/types"

import { OnboardingScreen } from "./OnboardingScreen"

vi.mock("~src/services/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~src/services/api")>()),
  apiGetSignInOptions: vi.fn(async () => ({
    providers: ["google", "github"],
    emailSignup: true
  })),
  apiRegister: vi.fn(async () => ({ status: "verification_sent" })),
  apiResendVerification: vi.fn(async () => ({ status: "sent_if_waiting" })),
  apiForgotPassword: vi.fn(async () => ({ status: "sent_if_registered" }))
}))

// The compact provider row names each mark with an app tooltip.
stubResizeObserver()

const loginWithEmail = vi.fn()
const loginWithGoogle = vi.fn()
const verifyEmailCode = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({
    loginWithEmail,
    loginWithGoogle,
    verifyEmailCode,
    loginWithGithub: vi.fn(),
    isAuthenticated: false,
    user: null
  })
  useSavedSpacesStore.setState({ savedSpaces: [] })
  useSyncConflict.setState({ pending: false })
})

/** The form appears once the sign-in options are known (no late rows pushing it down). */
const ready = () =>
  screen.findByRole("button", { name: /Continue with Google/ })

/** The chrome typings overload each call with a callback form; the mocks answer with promises. */
const resolve = (fn: unknown, value: unknown) =>
  (fn as ReturnType<typeof vi.fn>).mockResolvedValue(value)

const space = (id: string, tabs: number): SavedSpace =>
  ({
    id,
    name: id,
    order: 0,
    projects: [
      {
        id: `${id}p`,
        name: "P",
        order: 0,
        categories: [
          {
            id: `${id}c`,
            name: "C",
            order: 0,
            groups: [
              {
                id: `${id}g`,
                name: "G",
                order: 0,
                tabs: Array.from({ length: tabs }, (_, i) => ({
                  id: `${id}t${i}`,
                  title: "t",
                  url: "https://example.com",
                  favicon: "",
                  order: i
                }))
              }
            ]
          }
        ]
      }
    ]
  }) as SavedSpace

describe("sign-in screen", () => {
  it("leads with a neutral heading and the one-click providers, email after", async () => {
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    expect(
      screen.getByRole("heading", { name: "Your tabs, on every device" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Welcome back")).not.toBeInTheDocument()
    await screen.findByRole("button", { name: /Continue with GitHub/ })
    const order = screen.getAllByRole("button").map((b) => b.textContent ?? "")
    expect(
      order.findIndex((t) => t.includes("Continue with Google"))
    ).toBeLessThan(order.findIndex((t) => t === "Sign in"))
  })

  it("keeps field labels while typing and reports errors as an alert", async () => {
    loginWithEmail.mockRejectedValue(new Error("Invalid email or password"))
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.type(screen.getByLabelText("Email"), "me@example.com")
    await user.type(screen.getByLabelText("Password"), "wrongpass")
    expect(screen.getByLabelText("Email")).toHaveValue("me@example.com")
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid email or password"
    )
    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "aria-describedby",
      "signin-error"
    )
  })

  it("shows an example email and a password instruction as placeholders", async () => {
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "placeholder",
      "you@example.com"
    )
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "placeholder",
      "Enter your password"
    )
  })

  it("offers email sign-up and reset only when the server can send the link", async () => {
    vi.mocked(apiGetSignInOptions).mockResolvedValueOnce({
      providers: ["google"],
      emailSignup: false
    })
    const { unmount } = render(<OnboardingScreen onBack={vi.fn()} />)
    await screen.findByRole("button", { name: /Continue with Google/ })
    expect(
      screen.queryByRole("button", { name: "Create an account" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Forgot password?" })
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "autocomplete",
      "current-password"
    )
    unmount()
    render(<OnboardingScreen onBack={vi.fn()} />)
    expect(
      await screen.findByRole("button", { name: "Create an account" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Forgot password?" })
    ).toBeInTheDocument()
  })

  it("creates an account with any email, then takes the emailed code or signs in by itself after the link", async () => {
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.click(
      await screen.findByRole("button", { name: "Create an account" })
    )
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "autocomplete",
      "new-password"
    )
    await user.type(screen.getByLabelText("Email"), " me@own-domain.test ")
    await user.type(screen.getByLabelText("Password"), "password1")
    await user.click(screen.getByRole("button", { name: "Create account" }))
    expect(apiRegister).toHaveBeenCalledWith("me@own-domain.test", "password1")
    // Just created: a finished moment, and what is left to do.
    expect(await screen.findByText("Account created")).toBeInTheDocument()
    expect(screen.queryByText("Check your email")).not.toBeInTheDocument()
    expect(screen.getByText("me@own-domain.test")).toBeInTheDocument()
    // One email a minute: the resend waits, and says how long.
    expect(
      screen.getByRole("button", { name: /Resend email in \d+s/ })
    ).toBeDisabled()
    // The code goes with the password this sign-up was made with; the sixth digit sends it.
    expect(screen.getByRole("button", { name: "Verify" })).toBeDisabled()
    verifyEmailCode.mockRejectedValueOnce(
      serverError(
        400,
        "Incorrect code. Check the email or resend it.",
        "invalid_code"
      )
    )
    loginWithEmail.mockRejectedValueOnce(
      serverError(401, "Wrong email or password.", "invalid_credentials", {
        action: "finish_signup"
      })
    )
    await user.type(screen.getByLabelText("Code"), "123456")
    expect(verifyEmailCode).toHaveBeenCalledWith(
      "me@own-domain.test",
      "password1",
      "123456"
    )
    expect(
      await screen.findByText("Incorrect code. Check the email or resend it.")
    ).toBeInTheDocument()
    // Verified through the link meanwhile: the used code is refused, signing in works.
    verifyEmailCode.mockRejectedValueOnce(
      serverError(
        400,
        "Incorrect code. Check the email or resend it.",
        "invalid_code"
      )
    )
    loginWithEmail.mockResolvedValueOnce(undefined)
    await user.click(screen.getByRole("button", { name: "Verify" }))
    expect(loginWithEmail).toHaveBeenLastCalledWith(
      "me@own-domain.test",
      "password1"
    )
    // Back from the email: it tries to sign in without being asked.
    loginWithEmail.mockResolvedValueOnce(undefined)
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(loginWithEmail).toHaveBeenLastCalledWith(
      "me@own-domain.test",
      "password1"
    )
    // A typo in the address: back to the form, address kept.
    await user.click(
      screen.getByRole("button", { name: "Use a different email" })
    )
    expect(
      screen.getByRole("button", { name: "Create account" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Email")).toHaveValue("me@own-domain.test")
  })

  it("offers to finish an unfinished sign-up from a refused sign-in, and resends after the wait", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // The server answers a waiting sign-up as it does a wrong password.
      loginWithEmail.mockRejectedValueOnce(
        serverError(401, "Wrong email or password.", "invalid_credentials", {
          action: "finish_signup"
        })
      )
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<OnboardingScreen onBack={vi.fn()} />)
      await ready()
      // The modal enables its own pointer events on a later render that a timer
      // schedules; with fake timers that timer has to run before typing.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      await user.type(screen.getByLabelText("Email"), " me@own-domain.test")
      await user.type(screen.getByLabelText("Password"), "password1")
      await user.click(screen.getByRole("button", { name: "Sign in" }))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Wrong email or password. Finish signing up"
      )
      await user.click(
        screen.getByRole("button", { name: "Finish signing up" })
      )
      // A code for this email and password, never a resend of whatever sign-up is newest.
      expect(apiResendVerification).toHaveBeenCalledWith(
        "me@own-domain.test",
        "password1"
      )
      expect(apiRegister).not.toHaveBeenCalled()
      expect(await screen.findByText("Check your email")).toBeInTheDocument()
      act(() => {
        vi.advanceTimersByTime(61_000)
      })
      await user.click(
        await screen.findByRole("button", { name: "Resend email" })
      )
      expect(apiResendVerification).toHaveBeenCalledTimes(2)
      expect(apiResendVerification).toHaveBeenLastCalledWith(
        "me@own-domain.test",
        "password1"
      )
      expect(await screen.findByText(/Sent again/)).toBeInTheDocument()
      // The server's own wait wins when it asks for one.
      vi.mocked(apiResendVerification).mockRejectedValueOnce(
        serverError(
          429,
          "Email just sent. Ask again in 42s.",
          "email_throttled",
          { retryAfter: 42 }
        )
      )
      act(() => {
        vi.advanceTimersByTime(61_000)
      })
      await user.click(
        await screen.findByRole("button", { name: "Resend email" })
      )
      expect(await screen.findByText(/Ask again in 42s/)).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: /Resend email in \d+s/ })
      ).toBeDisabled()
      // A wait of hours (the per-day cap) reads in hours, on the note and the button.
      vi.mocked(apiResendVerification).mockRejectedValueOnce(
        serverError(
          429,
          "Email just sent. Ask again in 2 h.",
          "email_throttled",
          { retryAfter: 7200 }
        )
      )
      act(() => {
        vi.advanceTimersByTime(43_000)
      })
      await user.click(
        await screen.findByRole("button", { name: "Resend email" })
      )
      expect(await screen.findByText(/Ask again in 2 h\./)).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Resend email in 2 h" })
      ).toBeDisabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("offers to finish signing up only after a refused password, and says why it could not", async () => {
    const user = userEvent.setup()
    loginWithEmail.mockRejectedValueOnce(
      serverError(
        500,
        "FlexTab is busy. Try again in a moment.",
        "server_error"
      )
    )
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.type(screen.getByLabelText("Email"), "me@own-domain.test")
    await user.type(screen.getByLabelText("Password"), "password1")
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(
      await screen.findByText("FlexTab is busy. Try again in a moment.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Finish signing up" })
    ).toBeNull()
    // Refused, then the send itself is held back: the form says so and stays.
    loginWithEmail.mockRejectedValueOnce(
      serverError(401, "Wrong email or password.", "invalid_credentials", {
        action: "finish_signup"
      })
    )
    vi.mocked(apiResendVerification).mockRejectedValueOnce(
      serverError(
        429,
        "Email just sent. Ask again in 42s.",
        "email_throttled",
        { retryAfter: 42 }
      )
    )
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    await user.click(
      await screen.findByRole("button", { name: "Finish signing up" })
    )
    expect(
      await screen.findByText("Email just sent. Ask again in 42s.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Finish signing up" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument()
  })

  it("resets a forgotten password by email, with the typed address", async () => {
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.type(screen.getByLabelText("Email"), "me@own-domain.test")
    await user.click(
      await screen.findByRole("button", { name: "Forgot password?" })
    )
    expect(screen.getByLabelText("Email")).toHaveValue("me@own-domain.test")
    vi.mocked(apiForgotPassword).mockRejectedValueOnce(
      serverError(
        503,
        "Email sign-up is not available right now. Use Google or GitHub.",
        "email_unavailable"
      )
    )
    await user.click(screen.getByRole("button", { name: "Send reset link" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Email sign-up is not available right now. Use Google or GitHub."
    )
    await user.click(screen.getByRole("button", { name: "Send reset link" }))
    expect(apiForgotPassword).toHaveBeenLastCalledWith("me@own-domain.test")
    expect(await screen.findByText("Check your email")).toBeInTheDocument()
    expect(screen.getByText(/a reset link is on its way/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back to sign in" }))
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument()
  })

  it("draws the actions all at once when the options are known, so nothing moves in later", async () => {
    let answer: (v: {
      providers: string[]
      emailSignup: boolean
    }) => void = () => {}
    vi.mocked(apiGetSignInOptions).mockReturnValueOnce(
      new Promise((r) => {
        answer = r
      })
    )
    render(<OnboardingScreen onBack={vi.fn()} />)
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Continue with/ })
    ).not.toBeInTheDocument()
    await act(async () =>
      answer({ providers: ["google", "github"], emailSignup: true })
    )
    expect(
      screen.getByRole("button", { name: /Continue with GitHub/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Forgot password?" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Continue with Google/ })
    ).toHaveFocus()
    // The message line under the button is there, empty, so a message never moves anything.
    expect(screen.getByRole("alert")).toBeEmptyDOMElement()
  })

  it("offers sync in the person's own numbers, with the privacy promise", async () => {
    useSavedSpacesStore.setState({
      savedSpaces: [space("a", 2), space("b", 1)]
    })
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Back up 3 tabs. Open them anywhere."
    )
    expect(
      screen.getByText("We never read or sell your browsing.")
    ).toBeInTheDocument()
  })

  it("offers sync without numbers to an empty workspace", async () => {
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Open your tabs on any computer."
    )
  })

  it("offers GitLab and Discord when the server has them, as one row of named marks past two providers", async () => {
    const loginWithGitlab = vi.fn(),
      loginWithDiscord = vi.fn()
    useAuthStore.setState({ loginWithGitlab, loginWithDiscord })
    vi.mocked(apiGetSignInOptions).mockResolvedValueOnce({
      providers: ["discord", "google", "gitlab", "github"],
      emailSignup: true
    })
    const user = userEvent.setup()
    render(
      <TooltipProvider>
        <OnboardingScreen onBack={vi.fn()} />
      </TooltipProvider>
    )
    const google = await ready()
    const row = ["Google", "GitHub", "GitLab", "Discord"].map((n) =>
      screen.getByRole("button", { name: `Continue with ${n}` })
    )
    // Fixed order whatever the server lists; marks only, the name is the button's label.
    expect(
      row.every(
        (b) => b.textContent === "" && b.parentElement === google.parentElement
      )
    ).toBe(true)
    expect(google).toHaveFocus()
    await user.click(row[2])
    expect(loginWithGitlab).toHaveBeenCalledOnce()
    await user.click(row[3])
    expect(loginWithDiscord).toHaveBeenCalledOnce()
  })

  it("keeps full buttons with their names for two providers or fewer", async () => {
    vi.mocked(apiGetSignInOptions).mockResolvedValueOnce({
      providers: ["gitlab", "google"],
      emailSignup: false
    })
    render(<OnboardingScreen onBack={vi.fn()} />)
    expect((await ready()).textContent).toBe("Continue with Google")
    expect(
      screen.getByRole("button", { name: "Continue with GitLab" })
    ).toHaveTextContent("Continue with GitLab")
    expect(
      screen.queryByRole("button", { name: /Continue with (GitHub|Discord)/ })
    ).not.toBeInTheDocument()
  })

  it("waits on the provider's tab, can bring it back, and can stop", async () => {
    resolve(chrome.storage.session.get, { [OAUTH_PENDING_KEY]: { tabId: 7 } })
    resolve(chrome.tabs.update, { windowId: 3 })
    resolve(chrome.tabs.remove, undefined)
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.click(
      screen.getByRole("button", { name: /Continue with Google/ })
    )
    expect(loginWithGoogle).toHaveBeenCalledOnce()
    expect(
      await screen.findByText("Finish in the Google tab")
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Open the Google tab" })
    )
    expect(chrome.tabs.update).toHaveBeenCalledWith(7, { active: true })
    await vi.waitFor(() =>
      expect(chrome.windows.update).toHaveBeenCalledWith(3, { focused: true })
    )
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(chrome.tabs.remove).toHaveBeenCalledWith(7)
    expect(
      screen.getByRole("button", { name: /Continue with Google/ })
    ).toBeInTheDocument()
    resolve(chrome.storage.session.get, {})
  })

  it("says so when the provider's tab is closed without signing in, and can try again", async () => {
    resolve(chrome.storage.session.get, { [OAUTH_PENDING_KEY]: { tabId: 7 } })
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.click(
      screen.getByRole("button", { name: /Continue with Google/ })
    )
    await screen.findByText("Finish in the Google tab")
    const onRemoved = vi
      .mocked(chrome.tabs.onRemoved.addListener)
      .mock.calls.at(-1)![0] as (tabId: number) => void
    act(() => onRemoved(8)) // another tab: still waiting
    expect(screen.getByText("Finish in the Google tab")).toBeInTheDocument()
    await act(async () => onRemoved(7))
    expect(
      await screen.findByText("The Google tab was closed")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(loginWithGoogle).toHaveBeenCalledTimes(2)
    resolve(chrome.storage.session.get, {})
  })

  it("shows the result and the next computer once signed in, then goes back to the tabs", async () => {
    useSettingsStore.setState({ autoSync: true })
    useSavedSpacesStore.setState({ savedSpaces: [space("a", 2)] })
    const onBack = vi.fn()
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={onBack} />)
    await ready()
    act(() =>
      useAuthStore.setState({
        isAuthenticated: true,
        user: {
          id: "u",
          email: "u@example.invalid",
          name: "U",
          avatar: "",
          provider: "google",
          has_password: false
        } as never
      })
    )
    expect(screen.getByText("Sync is on")).toBeInTheDocument()
    expect(screen.getByText("Backing up 2 tabs…")).toBeInTheDocument()
    expect(screen.getByText("Sign in with Google")).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Go to my tabs" }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("says auto-sync is off instead of claiming a backup", async () => {
    useSettingsStore.setState({ autoSync: false })
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    act(() => useAuthStore.setState({ isAuthenticated: true }))
    expect(screen.getByText("You're signed in")).toBeInTheDocument()
    expect(screen.getByText(/Auto-sync is off/)).toBeInTheDocument()
    useSettingsStore.setState({ autoSync: true })
  })

  it("goes straight back to the tabs when already signed in", () => {
    useAuthStore.setState({ isAuthenticated: true })
    const onBack = vi.fn()
    render(<OnboardingScreen onBack={onBack} />)
    expect(onBack).toHaveBeenCalledOnce()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("steps aside while the sync choice is open", () => {
    useSyncConflict.setState({ pending: true })
    render(<OnboardingScreen onBack={vi.fn()} />)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

describe("sign-in asks the browser for access to the server first", () => {
  const c = chrome as unknown as Record<string, unknown>
  afterEach(() => {
    delete c.permissions
  })

  it("stops before sending the email when access is refused, and says why", async () => {
    c.permissions = { request: vi.fn(async () => false) }
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await ready()
    await user.type(screen.getByLabelText("Email"), "me@example.com")
    await user.type(screen.getByLabelText("Password"), "password1")
    await user.click(screen.getByRole("button", { name: "Sign in" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Allow FlexTab to reach its server to sign in."
    )
    expect(loginWithEmail).not.toHaveBeenCalled()
  })

  it("does not open the provider when access is refused", async () => {
    c.permissions = { request: vi.fn(async () => false) }
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await user.click(await ready())
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Allow FlexTab to reach its server to sign in."
    )
    expect(loginWithGoogle).not.toHaveBeenCalled()
  })

  it("signs in as before once access is granted", async () => {
    const request = vi.fn(async () => true)
    c.permissions = { request }
    const user = userEvent.setup()
    render(<OnboardingScreen onBack={vi.fn()} />)
    await user.click(await ready())
    await vi.waitFor(() => expect(loginWithGoogle).toHaveBeenCalled())
    expect(request).toHaveBeenCalledOnce()
  })
})
