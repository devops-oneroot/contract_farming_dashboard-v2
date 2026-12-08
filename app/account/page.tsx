"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, Pencil, Trash2, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import { api, type Admin, type AdminRole, type Role, type RolesConfig } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Loader } from "../components/loading";
import { useRowLink } from "../components/row-link";
import { roleLabel, roleStyle } from "../lib/rbac";
import { Select } from "../components/ui";
import { FieldError } from "../components/field-error";
import { useFieldErrors } from "../lib/use-field-errors";

/** Red border on a field that has an error message under it. */
const red = (on: unknown) => (on ? " border-red-500!" : "");
import { asMobile, asName, LIMITS, MOBILE_DIGITS, mobileError, mobileHint, nameError } from "../lib/validation";

const MIN_PASSWORD = 8;
/** Dashboard passwords are not tied to a mobile number, so they may run longer than the app's. */
const MAX_PASSWORD = 64;

function formatDate(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
}

/**
 * Users - who can sign in to the dashboard and the role each has. The roles
 * themselves (and what each may do) are on the Roles & Access page.
 */
export default function AccountPage() {
  const rowLink = useRowLink();
  const { admin: current } = useAuth();
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [roles, setRoles] = useState<RolesConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** The add / edit popup: null closed, "new" to add, or the account being edited. */
  const [dialog, setDialog] = useState<"new" | Admin | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, r] = await Promise.all([api.listAdmins(), api.getRoles()]);
      setAdmins(a);
      setRoles(r);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load only sets state once the fetch it starts has answered
    load();
  }, [load]);

  const say = (ok: string | null, bad: string | null = null) => {
    setNotice(ok);
    setError(bad);
  };


  async function onDelete(a: Admin) {
    if (!window.confirm(`Remove ${a.name} (${a.mobile})? They will lose access to the dashboard.`)) return;
    say(null);
    try {
      await api.deleteAdmin(a._id);
      say(`${a.name} no longer has access.`);
      await load();
    } catch (err) {
      say(null, err instanceof Error ? err.message : "Could not remove user");
    }
  }

  /** Every role from the Roles page, in its order. */
  const roleList: Role[] = roles?.roles ?? [];
  const roleOf = (key?: string) => roleList.find((r) => r.key === (key ?? "admin"));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* The role cards (people per role, modules) live on Roles & Access now. */}
      {error &&<p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40">{error}</p>}
      {notice && (
        <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950/40 dark:text-green-400">
          {notice}
        </p>
      )}

      {/* Users: a count, then the way to the roles and to add someone. */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 text-sm font-medium">
            <Users size={16} className="text-brand-600" />
            {loading ? <Loader /> : `${admins.length} user${admins.length === 1 ? "" : "s"}`}
          </span>
          <Link
            href="/roles"
            title="Add, rename or delete roles, and set what each can view, add, edit and delete"
            className="ml-auto flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
          >
            <KeyRound size={15} /> Roles & Access
          </Link>
          <button
            onClick={() => setDialog("new")}
            className="flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white hover:bg-brand-600"
          >
            <UserPlus size={15} /> Add user
          </button>
        </div>
        {/* Fits the window and scrolls inside, its header pinned. */}
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Mobile</th>
                <th>Role</th>
                <th>Added</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {!loading && admins.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-zinc-500">
                    No users yet.
                  </td>
                </tr>
              )}
              {admins.map((a) => {
                const isSelf = a._id === current?._id;
                const r = a.role ?? "admin";
                return (
                  <tr key={a._id} {...rowLink(() => setDialog(a))}>
                    <td>
                      <span className="font-medium">{a.name}</span>
                      {isSelf && <span className="ml-2 text-xs text-zinc-500">(you)</span>}
                    </td>
                    <td>{a.mobile}</td>
                    <td>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${roleStyle(roleOf(r) ?? a)}`}>
                        {roleLabel(r, roleOf(r)?.label ?? a.roleLabel)}
                      </span>
                    </td>
                    <td className="text-zinc-500">{formatDate(a.createdAt)}</td>
                    <td>
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => setDialog(a)}
                          title="Edit name, mobile, role or password"
                          className="flex items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        {!isSelf && (
                          <button
                            onClick={() => onDelete(a)}
                            title="Remove access"
                            className="flex items-center gap-1.5 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:hover:bg-red-950/40"
                          >
                            <Trash2 size={14} /> Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {dialog && (
        <UserDialog
          editing={dialog === "new" ? null : dialog}
          roles={roleList}
          isSelf={dialog !== "new" && dialog._id === current?._id}
          onClose={() => setDialog(null)}
          onSaved={async (msg) => {
            setDialog(null);
            say(msg);
            await load();
          }}
        />
      )}
    </div>
  );
}

/**
 * Add a user, or edit one: the same form either way. When editing, the fields
 * start with the account's details and the password is optional (blank keeps
 * the current one). Your own role cannot be changed here.
 */
function UserDialog({
  editing,
  roles,
  isSelf,
  onClose,
  onSaved,
}: {
  editing: Admin | null;
  roles: Role[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [mobile, setMobile] = useState(editing?.mobile ?? "");
  const [mobileBlurred, setMobileBlurred] = useState(false);
  // A number saved before the 10-digit rule is accepted until it is changed.
  const mobileUnchanged = !!editing && mobile.trim() === (editing.mobile ?? "");
  const [role, setRole] = useState<AdminRole>(editing?.role ?? "admin");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { errors, check, clear, set } = useFieldErrors<"name" | "mobile" | "password">();

  // Esc closes, as in every other dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const ok = check({
      name: nameError(name),
      mobile: mobileUnchanged ? null : mobileError(mobile),
      password: /\s/.test(password)
        ? "Password cannot contain spaces"
        : !editing && password.length < MIN_PASSWORD
          ? `Password must be at least ${MIN_PASSWORD} characters`
          : editing && password && password.length < MIN_PASSWORD
            ? `New password must be at least ${MIN_PASSWORD} characters, or leave it blank`
            : null,
    });
    if (!ok) return;
    setBusy(true);
    try {
      if (editing) {
        const { admin } = await api.updateAdmin(editing._id, {
          name: name.trim(),
          mobile: mobile.trim(),
          ...(isSelf ? {} : { role }),
          ...(password ? { password } : {}),
        });
        onSaved(
          `${admin.name} updated.${password ? " Give them the new password." : ""}${
            !isSelf && role !== editing.role ? " The new role takes effect within half a minute." : ""
          }`
        );
      } else {
        const { admin } = await api.createAdmin(name.trim(), mobile.trim(), password, role);
        // Surfaced once, here: the backend never sends a password back, and there is no email
        // or SMS step - if this isn't passed on now, the only way back in is a new password.
        onSaved(`${admin.name} can now sign in with ${admin.mobile} as ${roleLabel(role, roles.find((r) => r.key === role)?.label)}. Give them the password you just set.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save";
      // A reply about one field goes under that field.
      if (/mobile|number|registered/i.test(msg)) set("mobile", msg);
      else if (/password/i.test(msg)) set("password", msg);
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const field =
    "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-zinc-700";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="modal-panel sm:max-w-md">
        <div className="flex items-start gap-3 border-b border-zinc-100 px-5 py-4 dark:border-zinc-900">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15">
            {editing ? <Pencil size={17} /> : <UserPlus size={17} />}
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">{editing ? "Edit user" : "Add user"}</h2>
            <p className="truncate text-xs text-zinc-500">
              {editing ? `${editing.name} · ${editing.mobile}` : "They sign in with this mobile number and password."}
            </p>
          </div>
          <button type="button" onClick={onClose} className="ml-auto shrink-0 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-500">Name</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => {
                setName(asName(e.target.value));
                clear("name");
              }}
              maxLength={LIMITS.name}
              placeholder="Full name"
              aria-invalid={!!errors.name}
              className={field + red(errors.name)}
            />
            <FieldError message={errors.name} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-500">Mobile number</span>
            <input
              value={mobile}
              onChange={(e) => {
                setMobile(asMobile(e.target.value));
                clear("mobile");
              }}
              onBlur={() => setMobileBlurred(true)}
              maxLength={MOBILE_DIGITS}
              inputMode="numeric"
              placeholder="9900768505"
              aria-invalid={!!errors.mobile}
              className={field + red(errors.mobile || (!mobileUnchanged && mobileHint(mobile, mobileBlurred)))}
            />
            <FieldError message={errors.mobile ?? (mobileUnchanged ? null : mobileHint(mobile, mobileBlurred))} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-500">Role</span>
            <Select
              value={role}
              onChange={(e) => setRole(e.target.value as AdminRole)}
              disabled={isSelf}
              aria-label="Role"
              className="w-full"
            >
              {/* The account's current role stays pickable even if the list has not loaded. */}
              {(roles.length ? roles : [{ key: role, label: roleLabel(role, editing?.roleLabel) } as Role]).map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </Select>
            {isSelf && <span className="mt-1 block text-xs text-zinc-400">You cannot change your own role.</span>}
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-500">
              {editing ? "New password (leave blank to keep the current one)" : "Password"}
            </span>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value.replace(/\s/g, ""));
                  clear("password");
                }}
                maxLength={MAX_PASSWORD}
                placeholder={`At least ${MIN_PASSWORD} characters`}
                autoComplete="new-password"
                aria-invalid={!!errors.password}
                className={`${field} pr-10${red(errors.password)}`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <FieldError message={errors.password} />
          </label>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40">{error}</p>}
          <p className="text-xs text-zinc-400">Tell them the password yourself - the dashboard cannot show it again.</p>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-zinc-100 px-5 py-3 sm:flex-row sm:justify-end dark:border-zinc-900">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-900">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60"
          >
            {busy ? "Saving…" : editing ? "Save changes" : "Add user"}
          </button>
        </div>
      </form>
    </div>
  );
}
