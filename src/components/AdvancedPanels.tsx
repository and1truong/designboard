import { useEffect, useState } from 'react';
import { cloudService, type CloudDesignSummary, type CloudWorkspaceDetails, type CloudWorkspaceMember } from '../editor/services/CloudService';
import { useEditorStore } from '../stores/editorStore';

function cloudDesignMetadata(design: CloudDesignSummary): string {
  return `${design.workspaceName ? `${design.workspaceName} · ${design.workspaceRole}` : 'Personal'} · r${design.revision} · ${new Date(design.updatedAt).toLocaleString()}`;
}

function WorkspaceRenameControl({ workspaceId, name, onDone }: { workspaceId: string; name: string; onDone: () => void }) {
  const renameWorkspace = useEditorStore((state) => state.renameWorkspace);
  const [draft, setDraft] = useState(name);
  const clean = draft.trim();
  return (
    <div className="workspace-operation-row">
      <input aria-label="Workspace name" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <button className="mini-button" disabled={clean.length < 2 || clean === name} onClick={() => {
        void renameWorkspace(workspaceId, clean).then((ok) => { if (ok) onDone(); });
      }}>Rename</button>
    </div>
  );
}

function WorkspaceTransferControl({ workspaceId, members, onDone }: { workspaceId: string; members: CloudWorkspaceMember[]; onDone: () => void }) {
  const transferWorkspaceOwnership = useEditorStore((state) => state.transferWorkspaceOwnership);
  const [targetUserId, setTargetUserId] = useState('');
  const candidates = members.filter((member) => member.role !== 'owner');
  if (!candidates.length) return null;
  return (
    <div className="workspace-operation-row">
      <select aria-label="Transfer ownership to" value={targetUserId} onChange={(event) => setTargetUserId(event.target.value)}>
        <option value="">Transfer ownership…</option>
        {candidates.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.role}</option>)}
      </select>
      <button className="mini-button danger" disabled={!targetUserId} onClick={() => {
        const target = candidates.find((member) => member.id === targetUserId);
        if (!target || !window.confirm(`Transfer workspace ownership to ${target.email}? You will become an editor.`)) return;
        void transferWorkspaceOwnership(workspaceId, targetUserId).then((ok) => {
          if (ok) {
            setTargetUserId('');
            onDone();
          }
        });
      }}>Transfer</button>
    </div>
  );
}

function WorkspaceExportControl({ workspaceId, name, onDone }: { workspaceId: string; name: string; onDone: () => void }) {
  const exportWorkspaceBackup = useEditorStore((state) => state.exportWorkspaceBackup);
  return (
    <div className="workspace-operation-row">
      <small>Export workspace data as a redacted JSON backup.</small>
      <button className="mini-button" onClick={() => {
        void exportWorkspaceBackup(workspaceId).then((backup) => {
          if (!backup) return;
          const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace'}-backup.json`;
          document.body.append(anchor);
          anchor.click();
          anchor.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          onDone();
        });
      }}>Export backup</button>
    </div>
  );
}

function WorkspaceImportControl() {
  const importWorkspaceBackup = useEditorStore((state) => state.importWorkspaceBackup);
  const [restoredName, setRestoredName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="workspace-import-control">
      <small>Restore a redacted backup as a new workspace. Members, invites and share links are not restored.</small>
      <div className="workspace-operation-row">
        <input aria-label="Restore name override" value={restoredName} onChange={(event) => setRestoredName(event.target.value)} placeholder="Optional restored name" />
        <label className="mini-button workspace-import-label">
          {busy ? 'Importing…' : 'Import backup'}
          <input
            aria-label="Workspace backup file"
            className="workspace-import-file"
            type="file"
            accept="application/json,.json"
            disabled={busy}
            onChange={(event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = '';
              if (!file) return;
              setBusy(true);
              void (async () => {
                try {
                  let backup: unknown;
                  try {
                    backup = JSON.parse(await file.text());
                  } catch {
                    window.alert('Backup file is not valid JSON');
                    return;
                  }
                  const ok = await importWorkspaceBackup(backup, restoredName.trim() || undefined);
                  if (ok) setRestoredName('');
                } finally {
                  setBusy(false);
                }
              })();
            }}
          />
        </label>
      </div>
    </div>
  );
}

function WorkspaceDeleteControl({ workspaceId, name }: { workspaceId: string; name: string }) {
  const deleteWorkspace = useEditorStore((state) => state.deleteWorkspace);
  const [confirmation, setConfirmation] = useState('');
  return (
    <div className="workspace-delete-control">
      <small>Type <strong>{name}</strong> to permanently delete this workspace and its cloud designs.</small>
      <div className="workspace-operation-row">
        <input aria-label="Delete workspace confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder={name} />
        <button className="mini-button danger" disabled={confirmation.trim() !== name} onClick={() => {
          void deleteWorkspace(workspaceId, confirmation.trim()).then((ok) => { if (ok) setConfirmation(''); });
        }}>Delete workspace</button>
      </div>
    </div>
  );
}

export function CloudSection() {
  const user = useEditorStore((state) => state.cloudUser);
  const designs = useEditorStore((state) => state.cloudDesigns);
  const billing = useEditorStore((state) => state.cloudBilling);
  const workspaces = useEditorStore((state) => state.cloudWorkspaces);
  const workspaceId = useEditorStore((state) => state.cloudWorkspaceId);
  const documentId = useEditorStore((state) => state.document.id);
  const error = useEditorStore((state) => state.cloudError);
  const cloudSignup = useEditorStore((state) => state.cloudSignup);
  const cloudLogin = useEditorStore((state) => state.cloudLogin);
  const cloudLogout = useEditorStore((state) => state.cloudLogout);
  const saveCloud = useEditorStore((state) => state.saveCloud);
  const loadCloudDesign = useEditorStore((state) => state.loadCloudDesign);
  const deleteCloudDesign = useEditorStore((state) => state.deleteCloudDesign);
  const cloudAutoSync = useEditorStore((state) => state.cloudAutoSync);
  const setCloudAutoSync = useEditorStore((state) => state.setCloudAutoSync);
  const openBillingCheckout = useEditorStore((state) => state.openBillingCheckout);
  const openBillingPortal = useEditorStore((state) => state.openBillingPortal);
  const selectCloudWorkspace = useEditorStore((state) => state.selectCloudWorkspace);
  const createWorkspace = useEditorStore((state) => state.createWorkspace);
  const createWorkspaceInvite = useEditorStore((state) => state.createWorkspaceInvite);
  const updateWorkspaceMemberRole = useEditorStore((state) => state.updateWorkspaceMemberRole);
  const refreshWorkspaces = useEditorStore((state) => state.refreshWorkspaces);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [workspaceName, setWorkspaceName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [inviteLink, setInviteLink] = useState('');
  const [workspaceDetailsState, setWorkspaceDetailsState] = useState<{ workspaceId: string; details: CloudWorkspaceDetails } | undefined>();
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === workspaceId);
  const ownedWorkspaceCount = workspaces.filter((workspace) => workspace.role === 'owner').length;
  const ownedWorkspaceLimit = billing?.plan === 'pro' ? 10 : 1;
  const currentCloudDesign = designs.find((design) => design.id === documentId);
  const effectiveCloudRole = currentCloudDesign?.workspaceRole ?? selectedWorkspace?.role ?? 'owner';

  useEffect(() => {
    let cancelled = false;
    if (!user || !workspaceId || !selectedWorkspace) return;
    cloudService.workspaceDetails(workspaceId)
      .then((details) => { if (!cancelled) setWorkspaceDetailsState({ workspaceId, details }); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [user, workspaceId, selectedWorkspace]);
  const workspaceDetails = workspaceDetailsState?.workspaceId === workspaceId ? workspaceDetailsState.details : undefined;
  const setWorkspaceDetails = (details: CloudWorkspaceDetails) => {
    if (workspaceId) setWorkspaceDetailsState({ workspaceId, details });
  };
  const inviteLinkVisible = Boolean(inviteLink && workspaceDetails?.invites.some((invite) => !invite.acceptedAt && inviteLink.includes(invite.token)));

  if (!user) {
    return (
      <section className="cloud-panel">
        <h3>Cloud storage</h3>
        <p className="muted-copy">Đăng nhập để sync document lên backend. Local autosave vẫn hoạt động khi offline.</p>
        <label className="field">
          <span>Email</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
        </label>
        {mode === 'signup' && (
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Tên hiển thị" />
          </label>
        )}
        <label className="field">
          <span>Password</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Ít nhất 8 ký tự" />
        </label>
        {error && <p className="cloud-error">{error}</p>}
        <div className="quick-row">
          <button className="mini-button primary" onClick={() => void (mode === 'login' ? cloudLogin(email, password) : cloudSignup(email, password, name))}>
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
          <button className="mini-button" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
            {mode === 'login' ? 'Need account?' : 'Have account?'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="cloud-panel">
      <h3>Cloud storage</h3>
      <div className="cloud-user-row">
        <div>
          <strong>{user.name}</strong>
          <small>{user.email}</small>
        </div>
        <button className="mini-button" onClick={() => void cloudLogout()}>Sign out</button>
      </div>
      {billing && (
        <div className="billing-summary">
          <div>
            <strong>{billing.plan === 'pro' ? 'Pro plan' : 'Free plan'}</strong>
            <small>
              {billing.usage.cloudDesigns}/{billing.limits.cloudDesigns} cloud designs
              {billing.subscriptionStatus !== 'none' ? ` · ${billing.subscriptionStatus}` : ''}
            </small>
          </div>
          {billing.plan === 'free' && (
            <button className="mini-button primary" disabled={!billing.stripe.checkoutConfigured} onClick={() => void openBillingCheckout()}>
              Upgrade Pro
            </button>
          )}
          {billing.subscriptionStatus !== 'none' && billing.hasStripeCustomer && billing.stripe.portalConfigured && (
            <button className="mini-button" onClick={() => void openBillingPortal()}>Manage billing</button>
          )}
        </div>
      )}
      {billing && billing.plan === 'free' && !billing.stripe.checkoutConfigured && (
        <p className="muted-copy billing-note">Stripe checkout chưa cấu hình trên deployment này.</p>
      )}
      <div className="workspace-panel">
        <div className="workspace-heading">
          <strong>Workspaces</strong>
          <small>{ownedWorkspaceCount}/{ownedWorkspaceLimit} owned · {workspaces.length ? `${workspaces.length} workspace${workspaces.length === 1 ? '' : 's'}` : 'personal only'}</small>
        </div>
        <label className="field compact">
          <span>Scope for new saves</span>
          <select value={workspaceId ?? ''} onChange={(event) => selectCloudWorkspace(event.target.value || null)}>
            <option value="">Personal</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>{workspace.name} ({workspace.role})</option>
            ))}
          </select>
        </label>
        <div className="workspace-create-row">
          <input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="New team workspace" />
          <button className="mini-button" disabled={workspaceName.trim().length < 2} onClick={() => {
            void createWorkspace(workspaceName.trim()).then((ok) => { if (ok) setWorkspaceName(''); });
          }}>Create</button>
        </div>
        <WorkspaceImportControl />
        {selectedWorkspace && workspaceDetails && (
          <div className="workspace-details">
            <div className="workspace-heading">
              <strong>Members</strong>
              {workspaceDetails.usage && <small>{workspaceDetails.usage.seats}/{workspaceDetails.usage.limits.seatsPerWorkspace} seats</small>}
            </div>
            {selectedWorkspace.role === 'owner' && (
              <div className="workspace-owner-tools">
                <WorkspaceRenameControl
                  key={`rename-${selectedWorkspace.id}`}
                  workspaceId={selectedWorkspace.id}
                  name={selectedWorkspace.name}
                  onDone={() => {
                    void cloudService.workspaceDetails(selectedWorkspace.id).then((details) => setWorkspaceDetails(details)).catch(() => undefined);
                  }}
                />
                <WorkspaceTransferControl
                  key={`transfer-${selectedWorkspace.id}`}
                  workspaceId={selectedWorkspace.id}
                  members={workspaceDetails.members}
                  onDone={() => {
                    void cloudService.workspaceDetails(selectedWorkspace.id).then((details) => setWorkspaceDetails(details)).catch(() => undefined);
                  }}
                />
                <WorkspaceExportControl
                  workspaceId={selectedWorkspace.id}
                  name={selectedWorkspace.name}
                  onDone={() => {
                    void cloudService.workspaceDetails(selectedWorkspace.id).then((details) => setWorkspaceDetails(details)).catch(() => undefined);
                  }}
                />
                <WorkspaceDeleteControl key={`delete-${selectedWorkspace.id}-${selectedWorkspace.name}`} workspaceId={selectedWorkspace.id} name={selectedWorkspace.name} />
              </div>
            )}
            {workspaceDetails.members.map((member) => (
              <div className="workspace-member-row" key={member.id}>
                <div>
                  <strong>{member.name}</strong>
                  <small>{member.email} · {member.role}</small>
                </div>
                {selectedWorkspace.role === 'owner' && member.role !== 'owner' && (
                  <div className="workspace-member-actions">
                    <select aria-label={`Role for ${member.email}`} value={member.role} onChange={(event) => {
                      const role = event.target.value as 'editor' | 'viewer';
                      void updateWorkspaceMemberRole(selectedWorkspace.id, member.id, role).then(async (ok) => {
                        if (ok) setWorkspaceDetails(await cloudService.workspaceDetails(selectedWorkspace.id));
                      });
                    }}>
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <button className="mini-button danger" onClick={() => {
                      void cloudService.removeWorkspaceMember(selectedWorkspace.id, member.id).then(async () => {
                        setWorkspaceDetails(await cloudService.workspaceDetails(selectedWorkspace.id));
                        await refreshWorkspaces();
                      }).catch((removeError) => window.alert(removeError instanceof Error ? removeError.message : String(removeError)));
                    }}>Remove</button>
                  </div>
                )}
              </div>
            ))}
            {selectedWorkspace.role === 'owner' && (
              <div className="workspace-invite-form">
                <input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="invite@example.com" />
                <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as 'editor' | 'viewer')}>
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button className="mini-button" disabled={!inviteEmail.includes('@')} onClick={() => {
                  void createWorkspaceInvite(selectedWorkspace.id, inviteEmail.trim(), inviteRole).then(async (link) => {
                    if (link) {
                      setInviteLink(link);
                      setInviteEmail('');
                      setWorkspaceDetails(await cloudService.workspaceDetails(selectedWorkspace.id).catch(() => workspaceDetails));
                    }
                  });
                }}>Invite</button>
              </div>
            )}
            {inviteLinkVisible && (
              <div className="workspace-invite-link">
                <input readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} />
                <button className="mini-button" onClick={() => void navigator.clipboard?.writeText(inviteLink)}>Copy</button>
              </div>
            )}
            {selectedWorkspace.role === 'owner' && workspaceDetails.auditLogs.length > 0 && (
              <div className="workspace-audit-list">
                <strong>Activity</strong>
                {workspaceDetails.auditLogs.slice(0, 10).map((entry) => (
                  <div className="workspace-audit-row" key={entry.id}>
                    <span>{entry.action.replaceAll('.', ' ')}</span>
                    <small>{entry.actorEmail ?? 'system'} · {new Date(entry.createdAt).toLocaleString()}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {error && <p className="cloud-error">{error}</p>}
      <div className="quick-row cloud-save-row">
        <button className="mini-button primary" disabled={effectiveCloudRole === 'viewer'} onClick={() => void saveCloud()}>Save current to cloud</button>
        <label className="check-field autosync-field">
          <input type="checkbox" checked={cloudAutoSync} onChange={(event) => setCloudAutoSync(event.target.checked)} />
          <span>Auto-sync</span>
        </label>
      </div>
      <div className="cloud-design-list">
        {designs.length === 0 && <p className="muted-copy">Chưa có cloud document nào.</p>}
        {designs.map((design) => (
          <div className="cloud-design-row" key={design.id}>
            <div>
              <strong title={design.name}>{design.name}</strong>
              <small title={cloudDesignMetadata(design)}>
                {cloudDesignMetadata(design)}
              </small>
            </div>
            <button className="mini-button" onClick={() => void loadCloudDesign(design.id)}>Load</button>
            <button className="mini-button danger" disabled={Boolean(design.workspaceId) && design.workspaceRole !== 'owner'} onClick={() => {
              if (window.confirm(`Xóa cloud document "${design.name}"?`)) void deleteCloudDesign(design.id);
            }}>Delete</button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ShareSection() {
  const user = useEditorStore((state) => state.cloudUser);
  const documentId = useEditorStore((state) => state.document.id);
  const cloudDesigns = useEditorStore((state) => state.cloudDesigns);
  const shares = useEditorStore((state) => state.cloudShares);
  const createShareLink = useEditorStore((state) => state.createShareLink);
  const refreshShareLinks = useEditorStore((state) => state.refreshShareLinks);
  const revokeShareLink = useEditorStore((state) => state.revokeShareLink);
  const [feedback, setFeedback] = useState<{ documentId: string; latestLink: string; status: string } | undefined>();
  const currentCloudDesign = cloudDesigns.find((design) => design.id === documentId);

  useEffect(() => {
    if (user) void refreshShareLinks();
  }, [user, documentId, currentCloudDesign?.id, currentCloudDesign?.workspaceId, currentCloudDesign?.workspaceRole, refreshShareLinks]);

  if (!user) return null;

  if (currentCloudDesign?.workspaceId && currentCloudDesign.workspaceRole !== 'owner') {
    return (
      <section className="cloud-panel share-panel">
        <h3>Sharing</h3>
        <p className="muted-copy">Only the workspace owner can manage share links for this design.</p>
      </section>
    );
  }

  const createLink = async (role: 'viewer' | 'editor') => {
    setFeedback({ documentId, latestLink: '', status: 'Đang tạo share link…' });
    const link = await createShareLink(role);
    if (link) {
      setFeedback({ documentId, latestLink: link, status: `${role === 'editor' ? 'Editor' : 'Viewer'} link đã sẵn sàng.` });
      void navigator.clipboard?.writeText(link).catch(() => undefined);
    } else {
      setFeedback(undefined);
    }
  };

  const shareUrl = (token: string) => `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(token)}`;
  const visibleFeedback = feedback?.documentId === documentId ? feedback : undefined;
  const latestLinkActive = Boolean(visibleFeedback?.latestLink && shares.some((share) => visibleFeedback.latestLink.includes(share.token)));

  return (
    <section className="cloud-panel share-panel">
      <h3>Sharing</h3>
      <p className="muted-copy">Tạo link viewer/editor cho cloud document hiện tại. Ai có link đều mở được cho tới khi revoke.</p>
      <div className="quick-row">
        <button className="mini-button" onClick={() => void createLink('viewer')}>Copy viewer link</button>
        <button className="mini-button primary" onClick={() => void createLink('editor')}>Copy editor link</button>
      </div>
      {visibleFeedback?.status && (!visibleFeedback.latestLink || latestLinkActive) && <p className="generation-status">{visibleFeedback.status}</p>}
      {visibleFeedback?.latestLink && latestLinkActive && <input className="share-link-input" readOnly value={visibleFeedback.latestLink} onFocus={(event) => event.currentTarget.select()} />}
      <div className="share-list">
        {shares.map((share) => (
          <div className="share-row" key={share.token}>
            <div>
              <strong>{share.role}</strong>
              <small>{new Date(share.createdAt).toLocaleString()}</small>
            </div>
            <button className="mini-button" onClick={() => {
              const link = shareUrl(share.token);
              setFeedback({ documentId, latestLink: link, status: '' });
              void navigator.clipboard?.writeText(link).catch(() => undefined);
            }}>Copy</button>
            <button className="mini-button danger" onClick={() => void revokeShareLink(share.token)}>Revoke</button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function CollaborationSection() {
  const sharedToken = useEditorStore((state) => state.sharedToken);
  const role = useEditorStore((state) => state.sharedRole);
  const serverRevision = useEditorStore((state) => state.sharedServerRevision);
  const comments = useEditorStore((state) => state.sharedComments);
  const presence = useEditorStore((state) => state.sharedPresence);
  const conflict = useEditorStore((state) => state.sharedConflict);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const guestName = useEditorStore((state) => state.sharedGuestName);
  const cloudUser = useEditorStore((state) => state.cloudUser);
  const addSharedComment = useEditorStore((state) => state.addSharedComment);
  const setResolved = useEditorStore((state) => state.setSharedCommentResolved);
  const reloadSharedDocument = useEditorStore((state) => state.reloadSharedDocument);
  const overwriteSharedDocument = useEditorStore((state) => state.overwriteSharedDocument);
  const syncSharedNow = useEditorStore((state) => state.syncSharedNow);
  const setSharedGuestName = useEditorStore((state) => state.setSharedGuestName);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');

  if (!sharedToken) return null;

  const submit = async () => {
    if (!draft.trim()) return;
    const ok = await addSharedComment(draft, selectedIds[0]);
    if (ok) {
      setDraft('');
      setStatus('Comment đã gửi.');
    }
  };

  return (
    <section className="cloud-panel collaboration-panel">
      <h3>Collaboration</h3>
      <div className="collaboration-summary">
        <span className={`role-badge ${role === 'editor' ? 'editor' : 'viewer'}`}>{role === 'editor' ? 'Editor link' : 'View-only link'}</span>
        <small>server r{serverRevision ?? '?'}</small>
      </div>
      {role === 'viewer' && <p className="muted-copy">Link này read-only: server sẽ từ chối save, các thao tác edit trong UI cũng bị chặn.</p>}
      {conflict && (
        <div className="conflict-card">
          <strong>Sync conflict</strong>
          <p>{conflict}</p>
          <div className="quick-row">
            <button className="mini-button" onClick={() => void reloadSharedDocument()}>Reload server version</button>
            {role === 'editor' && <button className="mini-button danger" onClick={() => void overwriteSharedDocument()}>Overwrite server</button>}
          </div>
        </div>
      )}
      {role === 'editor' && (
        <button className="mini-button" onClick={() => void syncSharedNow().then((ok) => setStatus(ok ? 'Đã sync lên shared document.' : ''))}>Sync now</button>
      )}
      {!cloudUser && (
        <label className="field">
          <span>Guest display name</span>
          <input value={guestName} onChange={(event) => setSharedGuestName(event.target.value)} placeholder="Guest" />
        </label>
      )}
      <div className="presence-list">
        <strong>Online now</strong>
        {presence.length === 0 && <small>Chưa có ai khác đang mở link.</small>}
        {presence.map((person) => (
          <span key={person.clientId}>{person.name}{person.pageId ? ` · ${person.pageId}` : ''}</span>
        ))}
      </div>
      <div className="comments-list">
        <strong>Comments</strong>
        {comments.length === 0 && <small>Chưa có comment nào.</small>}
        {comments.map((comment) => (
          <div className={`comment-row ${comment.resolvedAt ? 'resolved' : ''}`} key={comment.id}>
            <div>
              <strong>{comment.authorName}</strong>
              <small>{new Date(comment.createdAt).toLocaleString()}{comment.elementId ? ` · ${comment.elementId}` : comment.pageId ? ` · ${comment.pageId}` : ''}</small>
              <p>{comment.body}</p>
            </div>
            <button className="mini-button" onClick={() => void setResolved(comment.id, !comment.resolvedAt)}>{comment.resolvedAt ? 'Reopen' : 'Resolve'}</button>
          </div>
        ))}
      </div>
      <label className="field">
        <span>{selectedIds[0] ? `Comment on ${selectedIds[0]}` : 'Comment on current page'}</span>
        <textarea rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Viết feedback cho collaborator…" />
      </label>
      {status && <p className="generation-status">{status}</p>}
      <button className="mini-button primary" onClick={() => void submit()}>Add comment</button>
    </section>
  );
}

