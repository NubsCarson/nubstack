import { CoreSpec, Policy, utf8Encode } from "@nubstack/core";
import {
  Alert,
  Button,
  Card,
  CardTitle,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  EmptyState,
  Input,
  Label,
  Textarea,
  cn,
} from "@repo/ui";
import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import type { ConsoleSearchResult, ConsoleSnapshot } from "../runtime.vibe";
import type { ConsoleActions } from "../useConsole.ts";

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  all: "All Sources",
  files: "Files",
  "local-files": "Local Files",
  "file-drop": "File Drop",
  notes: "Notes",
  imessage: "iMessage",
  discord: "Discord",
  telegram: "Telegram",
  email: "Email",
  antigravity: "Antigravity",
  codex: "Codex",
  "claude-code": "Claude Code",
};

export interface VaultPanelProps {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
  readonly searchResult?: ConsoleSearchResult | null;
  readonly isSearching?: boolean;
}

function PeopleGraphDialog({ snapshot, actions }: Pick<VaultPanelProps, "snapshot" | "actions">) {
  const { vault, metadata } = snapshot;
  const [open, setOpen] = useState(false);
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [linkPersonId, setLinkPersonId] = useState("");
  const [linkNamespace, setLinkNamespace] = useState("github");
  const [linkHandle, setLinkHandle] = useState("");

  const effectiveMergeSource = vault.people.includes(mergeSource) ? mergeSource : (vault.people[0] ?? "");
  const effectiveMergeTarget =
    vault.people.includes(mergeTarget) && mergeTarget !== effectiveMergeSource
      ? mergeTarget
      : (vault.people.find((personId) => personId !== effectiveMergeSource) ?? "");
  const effectiveLinkPersonId = vault.people.includes(linkPersonId) ? linkPersonId : (vault.people[0] ?? "");

  const canMergeSelected =
    effectiveMergeSource !== "" &&
    effectiveMergeTarget !== "" &&
    effectiveMergeSource !== effectiveMergeTarget &&
    vault.people.includes(effectiveMergeSource) &&
    vault.people.includes(effectiveMergeTarget);

  const handleLinkIdentity = (event: FormEvent) => {
    event.preventDefault();
    if (effectiveLinkPersonId === "" || linkHandle.trim() === "" || linkNamespace.trim() === "") return;
    actions.linkIdentity(effectiveLinkPersonId, linkNamespace, linkHandle);
    setLinkHandle("");
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          People Graph ({(snapshot.stats?.totalPeople ?? vault.people.length).toLocaleString()})
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogTitle>People Graph &amp; Identity Merge</DialogTitle>
        <div className="flex flex-col gap-4">
          {vault.people.length === 0 ? (
            <EmptyState title="No people indexed yet. Ingest messages or add contacts via CLI." />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {vault.people.map((personId) => {
                  const profile = metadata.people[personId];
                  const claims = vault.identities.filter((c) => c.personId === personId);
                  const edges = vault.edges.filter((e) => e.fromPersonId === personId || e.toPersonId === personId);
                  return (
                    <div
                      key={personId}
                      className="flex flex-col gap-2 rounded-md border border-border bg-card p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {profile?.displayName ?? personId}
                        </span>
                        <span className="font-mono text-muted-foreground">{personId}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {claims.map((claim) => (
                          <span
                            key={`${claim.namespace}:${claim.handle}`}
                            className="rounded-sm bg-muted px-2 py-0.5 font-mono text-foreground"
                          >
                            {claim.namespace}: {claim.handle}
                          </span>
                        ))}
                      </div>
                      {edges.length > 0 ? (
                        <div className="font-mono text-muted-foreground">
                          {edges.map((e) => `${e.fromPersonId} -[${e.relation}]-> ${e.toPersonId}`).join(" · ")}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {vault.people.length >= 2 ? (
                <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-3">
                  <div className="text-xs font-semibold text-foreground">Safe Duplicate Merge</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select
                      aria-label="Duplicate person to merge"
                      value={effectiveMergeSource}
                      onChange={(e) => setMergeSource(e.target.value)}
                      className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground"
                    >
                      {vault.people.map((personId) => (
                        <option key={personId} value={personId}>
                          Merge: {metadata.people[personId]?.displayName ?? personId}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Canonical target person"
                      value={effectiveMergeTarget}
                      onChange={(e) => setMergeTarget(e.target.value)}
                      className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground"
                    >
                      {vault.people.map((personId) => (
                        <option key={personId} value={personId}>
                          Into: {metadata.people[personId]?.displayName ?? personId}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canMergeSelected}
                    onClick={() => actions.mergePerson(effectiveMergeSource, effectiveMergeTarget)}
                  >
                    Merge Duplicate Into Canonical Person
                  </Button>
                </div>
              ) : null}

              <form onSubmit={handleLinkIdentity} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <select
                  aria-label="Person for new handle"
                  value={effectiveLinkPersonId}
                  onChange={(e) => setLinkPersonId(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  {vault.people.map((personId) => (
                    <option key={personId} value={personId}>
                      {metadata.people[personId]?.displayName ?? personId}
                    </option>
                  ))}
                </select>
                <Input
                  aria-label="Identity namespace"
                  placeholder="telegram"
                  value={linkNamespace}
                  onChange={(e) => setLinkNamespace(e.target.value)}
                />
                <Input
                  aria-label="Identity handle"
                  placeholder="@handle"
                  value={linkHandle}
                  onChange={(e) => setLinkHandle(e.target.value)}
                />
                <Button type="submit" size="sm" variant="outline" disabled={linkHandle.trim() === ""}>
                  Link Handle
                </Button>
              </form>
            </>
          )}

          {vault.retiredPeople.length > 0 ? (
            <div className="font-mono text-xs text-muted-foreground">
              Permanently retired IDs: {vault.retiredPeople.join(", ")}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FileDropCard({ snapshot, actions }: Pick<VaultPanelProps, "snapshot" | "actions">) {
  const { vault, stats } = snapshot;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");

  const ingestBrowserFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      void file
        .arrayBuffer()
        .then((buffer) => {
          const bytes = Array.from(new Uint8Array(buffer));
          const isMarkdown = file.name.toLowerCase().endsWith(".md") || file.type === "text/markdown";
          const previewText = isMarkdown
            ? new TextDecoder().decode(buffer).slice(0, 180)
            : `${file.name} (${bytes.length} bytes)`;
          actions.dropFile({
            fileName: file.name,
            mimeKind: file.type || (isMarkdown ? "text/markdown" : "application/octet-stream"),
            bytes,
            snippet: previewText,
            space: isMarkdown ? "Notes" : "Files",
            kind: isMarkdown ? "NoteItem" : "FileItem",
            sensitivity: "StandardLevel",
          });
        })
        .catch(() => undefined);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    ingestBrowserFiles(event.dataTransfer.files);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    ingestBrowserFiles(event.target.files);
    event.target.value = "";
  };

  const handleCreateNote = (event: FormEvent) => {
    event.preventDefault();
    const cleanTitle = noteTitle.trim();
    const cleanBody = noteBody.trim();
    if (cleanTitle === "" || cleanBody === "") return;
    const fileName = cleanTitle.endsWith(".md") ? cleanTitle : `${cleanTitle}.md`;
    actions.dropFile({
      fileName,
      mimeKind: "text/markdown",
      bytes: Array.from(utf8Encode(cleanBody)),
      snippet: cleanBody,
      space: "Notes",
      kind: "NoteItem",
      sensitivity: "StandardLevel",
    });
    setNoteTitle("");
    setNoteBody("");
  };

  const totalBlobs = stats?.totalBlobs ?? vault.blobs.length;
  const totalItems = stats?.totalItems ?? vault.items.length;
  const totalThreads = stats?.totalThreads ?? new Set(vault.items.map((item) => item.threadId)).size;

  return (
    <Card className="gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Local File Drop</CardTitle>
        <span className="font-mono text-xs text-muted-foreground">SHA-256 CAS</span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-6 text-center transition-colors",
          isDragging ? "border-primary bg-primary/10" : "border-input bg-muted/30",
        )}
      >
        <Input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label="Upload files to Nub Stack vault"
          onChange={handleFileChange}
          className="sr-only"
        />
        <span className="text-sm font-medium text-foreground">Drop files for SHA-256 dedup storage</span>
        <Button type="button" size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
          Choose Files
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md border border-border bg-background p-2">
          <div className="font-mono text-base font-semibold text-foreground">{totalItems.toLocaleString()}</div>
          <div className="text-xs text-muted-foreground">Items</div>
        </div>
        <div className="rounded-md border border-border bg-background p-2">
          <div className="font-mono text-base font-semibold text-foreground">{totalBlobs.toLocaleString()}</div>
          <div className="text-xs text-muted-foreground">Blobs</div>
        </div>
        <div className="rounded-md border border-border bg-background p-2">
          <div className="font-mono text-base font-semibold text-foreground">{totalThreads.toLocaleString()}</div>
          <div className="text-xs text-muted-foreground">Threads</div>
        </div>
      </div>

      <form onSubmit={handleCreateNote} className="flex flex-col gap-2.5 border-t border-border pt-3">
        <div className="text-xs font-semibold text-foreground">Quick Markdown Note</div>
        <Input
          aria-label="Markdown note filename"
          placeholder="meeting-notes.md"
          value={noteTitle}
          onChange={(e) => setNoteTitle(e.target.value)}
        />
        <Textarea
          aria-label="Markdown note content"
          placeholder="# Notes..."
          rows={3}
          value={noteBody}
          onChange={(e) => setNoteBody(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={noteTitle.trim() === "" || noteBody.trim() === ""}>
          Save Content-Addressed Note
        </Button>
      </form>
    </Card>
  );
}

export function VaultPanel({ snapshot, actions, searchResult = null, isSearching = false }: VaultPanelProps) {
  const { vault, policy, metadata } = snapshot;
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [humanConfirmed, setHumanConfirmed] = useState(false);

  const activeGrants = policy.grants.filter((g) => g.status === "GrantActive");
  const [selectedGrantId, setSelectedGrantId] = useState<string>(activeGrants[0]?.grantId ?? "");
  const effectiveGrant =
    activeGrants.find((g) => g.grantId === selectedGrantId) ?? activeGrants[0] ?? Policy.emptyGrant;

  const discoveredSources = Array.from(
    new Set([
      ...Object.keys(vault.cursors),
      ...vault.items.map((item) => item.sourceId),
    ]),
  ).sort();
  const filterSources = ["all", ...discoveredSources];

  const handleRunSearch = (event: FormEvent) => {
    event.preventDefault();
    actions.searchVault(searchQuery, sourceFilter);
    if (effectiveGrant.grantId !== "") {
      actions.runQuery(effectiveGrant.grantId, searchQuery, humanConfirmed);
    }
  };

  const handleSelectSource = (nextSource: string) => {
    setSourceFilter(nextSource);
    actions.searchVault(searchQuery, nextSource);
  };

  const usingBackendResults = searchResult !== null;
  const sourceItems = usingBackendResults ? searchResult.vaultItems : vault.items;
  const itemMetaMap = usingBackendResults ? searchResult.items : metadata.items;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleItems = usingBackendResults
    ? sourceItems
    : sourceItems.filter((item) => {
        if (sourceFilter !== "all" && item.sourceId !== sourceFilter) return false;
        if (normalizedQuery === "") return true;
        const meta = itemMetaMap[item.itemId];
        const person = metadata.people[item.authorPersonId];
        const identities = vault.identities
          .filter((claim) => claim.personId === item.authorPersonId)
          .map((claim) => `${claim.namespace} ${claim.handle}`)
          .join(" ");
        const searchable = [
          item.itemId,
          item.sourceId,
          item.space,
          item.blobSha256,
          meta?.title ?? "",
          meta?.snippet ?? "",
          person?.displayName ?? "",
          identities,
        ]
          .join(" ")
          .toLowerCase();
        return searchable.includes(normalizedQuery);
      });

  const totalIndexed = snapshot.stats?.totalItems ?? vault.items.length;

  return (
    <div className="flex flex-col gap-6">
      <Card className="gap-4 p-5">
        <search>
          <form onSubmit={handleRunSearch} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-60 flex-1">
                <Input
                  type="search"
                  aria-label="Unified Vault Search"
                  placeholder={`Search all ${totalIndexed.toLocaleString()} SQLite FTS5 items...`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <select
                aria-label="Active Query Grant"
                value={effectiveGrant.grantId}
                onChange={(e) => setSelectedGrantId(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {activeGrants.length === 0 ? (
                  <option value="">No Active Grant</option>
                ) : (
                  activeGrants.map((grant) => (
                    <option key={grant.grantId} value={grant.grantId}>
                      {grant.actorId}
                    </option>
                  ))
                )}
              </select>
              {policy.posture === "Paranoid" ? (
                <Label className="cursor-pointer rounded-md border border-primary bg-primary/10 px-2.5 py-2 text-xs text-foreground">
                  <Checkbox
                    checked={humanConfirmed}
                    onCheckedChange={(checked) => setHumanConfirmed(checked === true)}
                  />
                  Confirm Comms Read
                </Label>
              ) : null}
              <Button type="submit" size="sm" disabled={isSearching}>
                {isSearching ? "Searching..." : "Search FTS5"}
              </Button>
              <PeopleGraphDialog snapshot={snapshot} actions={actions} />
            </div>

            {filterSources.length > 1 ? (
              <div className="flex flex-wrap gap-1.5">
                {filterSources.map((src) => (
                  <Button
                    key={src}
                    type="button"
                    size="sm"
                    variant={sourceFilter === src ? "primary" : "outline"}
                    onClick={() => handleSelectSource(src)}
                  >
                    {SOURCE_LABELS[src] ?? src}
                  </Button>
                ))}
              </div>
            ) : null}
          </form>
        </search>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-4">
          <FileDropCard snapshot={snapshot} actions={actions} />
        </div>

        <div className="flex flex-col gap-4 lg:col-span-8">
          <Card className="gap-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>
                {usingBackendResults
                  ? `SQLite FTS5 Matches (${visibleItems.length.toLocaleString()})`
                  : `Latest Vault Items (${visibleItems.length.toLocaleString()} of ${totalIndexed.toLocaleString()})`}
              </CardTitle>
              <span className="font-mono text-xs text-muted-foreground">
                Posture: {policy.posture} · Read-Only Outbound: {vault.outboundDispatched}
              </span>
            </div>

            {effectiveGrant.grantId === "" ? (
              <Alert variant="warn">No active agent grant selected — every item is firewalled.</Alert>
            ) : null}

            {visibleItems.length === 0 ? (
              <EmptyState title="No vault items match the current query." />
            ) : (
              <div className="flex flex-col gap-2">
                {(usingBackendResults ? visibleItems : visibleItems.slice().reverse()).map((item) => {
                  const meta = itemMetaMap[item.itemId];
                  const author = metadata.people[item.authorPersonId];
                  const candidate: Policy.QueryCandidate = {
                    itemId: item.itemId,
                    space: CoreSpec.policySpaceOf(item.space),
                    sourceId: item.sourceId,
                    sensitivity: meta?.sensitivity ?? "StandardLevel",
                  };
                  const permitted =
                    effectiveGrant.grantId !== "" &&
                    Policy.itemPermittedForGrant(
                      policy.posture,
                      policy.encryptionAtRest,
                      policy.clock,
                      effectiveGrant,
                      candidate,
                      humanConfirmed,
                    );
                  return (
                    <div
                      key={item.itemId}
                      className="flex flex-col gap-1.5 rounded-md border border-border bg-background p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-sm bg-secondary px-2 py-0.5 font-mono text-xs text-secondary-foreground">
                            {SOURCE_LABELS[item.sourceId] ?? item.sourceId}
                          </span>
                          <span className="text-sm font-medium text-foreground">{meta?.title ?? item.itemId}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{item.space}</span>
                          <span
                            className={cn(
                              "rounded-sm px-2 py-0.5 font-mono text-xs",
                              permitted ? "bg-ok/15 text-ok" : "bg-destructive/10 text-destructive",
                            )}
                          >
                            {permitted ? "Permitted" : "Blocked"}
                          </span>
                        </div>
                      </div>
                      <p className={cn("text-xs text-muted-foreground", !permitted && "font-mono")}>
                        {permitted
                          ? (meta?.snippet ?? item.threadId)
                          : "Redacted by active security posture — grant elevation or confirmation required."}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-muted-foreground">
                        <span>
                          Author: {author?.displayName ?? item.authorPersonId} ·{" "}
                          {meta?.createdAt ?? `seq ${item.sourceSeq}`}
                        </span>
                        <span>sha256:{item.blobSha256.slice(0, 14)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
