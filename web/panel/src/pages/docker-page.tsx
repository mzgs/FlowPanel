import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  createDockerContainer,
  deleteDockerContainer,
  deleteDockerImage,
  downloadDockerContainerSnapshot,
  fetchDockerContainerDetails,
  fetchDockerContainerSettings,
  fetchDockerContainerLogs,
  fetchDockerContainers,
  fetchDockerImages,
  fetchDockerStatus,
  pullDockerImage,
  recreateDockerContainer,
  renameDockerContainer,
  restartDockerContainer,
  saveDockerContainerAsImage,
  startDockerContainer,
  stopDockerContainer,
  type DockerContainer,
  type DockerContainerDetails,
  type DockerContainerPortMapping,
  type DockerContainerSettings,
  type DockerContainerVolumeMapping,
  type DockerApiError,
  type DockerHubImage,
  type DockerImage,
  type DockerStatus,
  searchDockerHubImages,
  updateDockerContainerSettings,
  uploadDockerVolumeData,
} from "@/api/docker";
import {
  createDomain,
  fetchDomains,
  type DomainApiError,
  type DomainRecord,
  type EnvironmentVariable,
} from "@/api/domains";
import { fetchSystemStatus } from "@/api/system";
import { DockerVolumeMappingsEditor } from "@/components/docker-volume-mappings-editor";
import { EnvironmentVariablesEditor } from "@/components/environment-variables-editor";
import { FieldError } from "@/components/field-error";
import { ActionFeedbackIcon } from "@/components/action-feedback-icon";
import {
  Adjustments,
  Check,
  ChevronDownIcon,
  Docker,
  Download,
  DotsVertical,
  ExternalLink,
  HardDrive,
  LoaderCircle,
  Package,
  Pencil,
  PlayerPlayFilled,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  PlayerStop,
  Star,
  Trash2,
  World,
  XIcon,
} from "@/components/icons/lucide-icons";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { segmentedTabClassName } from "@/components/ui/tabs";
import { formatBytes } from "@/lib/format";
import { cn, getErrorMessage } from "@/lib/utils";
import { toast } from "sonner";

type LoadOptions = {
  silent?: boolean;
};

type DockerTab = "containers" | "images";
type DockerContainerAction = "start" | "stop" | "restart";
type DockerContainerMenuAction = "recreate" | "delete" | "snapshot" | "save-image";
type DockerContainerOperation = DockerContainerAction | DockerContainerMenuAction | "rename" | "settings";
type DockerImageOperation = "create" | "delete" | "pull";
type DockerContainerLogsState = {
  output: string;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
};

type DockerContainerResourcesState = {
  details: DockerContainerDetails | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
};

type DockerContainerActionErrors = Record<string, string>;
const emptyEnvironmentVariable: EnvironmentVariable = {
  key: "",
  value: "",
};

const emptyDockerVolumeMapping: DockerContainerVolumeMapping = {
  source: "",
  destination: "",
  read_only: false,
};

function getContainerStateMeta(state: DockerContainer["state"]) {
  switch (state) {
    case "running":
      return { label: "Running", dotClassName: "bg-[var(--app-ok)]" };
    case "restarting":
      return { label: "Restarting", dotClassName: "bg-[var(--app-warning)]" };
    case "paused":
      return { label: "Paused", dotClassName: "bg-[var(--app-warning)]" };
    case "created":
      return { label: "Stopped", dotClassName: "bg-muted-foreground/60" };
    case "dead":
      return { label: "Dead", dotClassName: "bg-[var(--app-danger)]" };
    case "exited":
      return { label: "Stopped", dotClassName: "bg-muted-foreground/60" };
    default:
      return { label: "Unknown", dotClassName: "bg-muted-foreground/60" };
  }
}

function getPageMeta(
  status: DockerStatus | null,
  containers: DockerContainer[],
  images: DockerImage[],
  activeTab: DockerTab,
) {
  if (!status) {
    if (activeTab === "containers" && containers.length > 0) {
      return `${containers.length} containers found on this node.`;
    }
    if (activeTab === "images" && images.length > 0) {
      return `${images.length} Docker images found on this node.`;
    }
    return activeTab === "containers"
      ? "Container inventory for this node."
      : "Docker image inventory for this node.";
  }

  if (!status.installed) {
    return "Docker is not installed on this node yet.";
  }

  if (!status.service_running) {
    return "Docker is installed, but the daemon is not running.";
  }

  if (activeTab === "containers") {
    const runningCount = containers.filter((container) => container.state === "running").length;
    if (containers.length === 0) {
      return "Docker is running. No containers were found.";
    }
    return `${containers.length} containers found, ${runningCount} running.`;
  }

  if (images.length === 0) {
    return "Docker is running. No images were found.";
  }

  return `${images.length} Docker images found on this node.`;
}

function getContainerLabel(container: DockerContainer) {
  const trimmedName = container.name.trim();
  if (trimmedName) {
    return trimmedName;
  }

  return container.id.slice(0, 12);
}

function isContainerStartable(state: DockerContainer["state"]) {
  switch (state) {
    case "running":
    case "restarting":
    case "paused":
      return false;
    default:
      return true;
  }
}

function getContainerActions(container: DockerContainer) {
  if (isContainerStartable(container.state)) {
    return [{ key: "start", label: "Start", icon: PlayerPlayFilled }] as const;
  }

  return [
    { key: "stop", label: "Stop", icon: PlayerStop },
    { key: "restart", label: "Restart", icon: RotateCcw },
  ] as const;
}

function getContainerActionPendingLabel(action: DockerContainerAction | null) {
  switch (action) {
    case "start":
      return "Starting...";
    case "stop":
      return "Stopping...";
    case "restart":
      return "Restarting...";
    default:
      return "";
  }
}

function getContainerOperationPendingLabel(action: DockerContainerOperation | null) {
  switch (action) {
    case "delete":
      return "Deleting...";
    case "rename":
      return "Renaming...";
    case "recreate":
      return "Recreating...";
    case "settings":
      return "Saving...";
    case "snapshot":
      return "Downloading...";
    case "save-image":
      return "Saving...";
    default:
      return getContainerActionPendingLabel(action);
  }
}

function getSuggestedDockerImageName(container: DockerContainer) {
  const label = getContainerLabel(container)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return `${label || "container"}:snapshot`;
}

function getDockerImageReference(image: DockerImage) {
  const reference = image.reference.trim();
  if (reference !== "") {
    return reference;
  }

  const repository = image.repository.trim();
  const tag = image.tag.trim();
  if (repository !== "" && repository !== "<none>" && tag !== "" && tag !== "<none>") {
    return `${repository}:${tag}`;
  }

  return image.id.trim();
}

function getDockerImageLabel(image: DockerImage) {
  const reference = getDockerImageReference(image);
  return reference !== "" ? reference : image.id.trim() || "Docker image";
}

function getContainerActionSuccessMessage(action: DockerContainerAction, container: DockerContainer) {
  switch (action) {
    case "start":
      return `Started container ${getContainerLabel(container)}.`;
    case "stop":
      return `Stopped container ${getContainerLabel(container)}.`;
    case "restart":
      return `Restarted container ${getContainerLabel(container)}.`;
  }
}

function sortDockerContainers(containers: DockerContainer[]) {
  return [...containers].sort((left, right) =>
    getContainerLabel(left).toLowerCase().localeCompare(getContainerLabel(right).toLowerCase()),
  );
}

function createDockerContainerLogsState(): DockerContainerLogsState {
  return {
    output: "",
    loading: false,
    refreshing: false,
    error: null,
  };
}

function createDockerContainerResourcesState(): DockerContainerResourcesState {
  return {
    details: null,
    loading: false,
    refreshing: false,
    error: null,
  };
}

function sameDockerPortMappings(left: DockerContainerPortMapping[], right: DockerContainerPortMapping[]) {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((port, index) => {
    const other = right[index];
    return (
      port.container_port === other.container_port &&
      port.host_ip === other.host_ip &&
      port.host_port === other.host_port
    );
  });
}

function sameEnvironmentVariables(left: EnvironmentVariable[], right: EnvironmentVariable[]) {
  if (left.length !== right.length) {
    return false;
  }

  return left.every(
    (variable, index) => variable.key === right[index]?.key && variable.value === right[index]?.value,
  );
}

function sameDockerVolumeMappings(left: DockerContainerVolumeMapping[], right: DockerContainerVolumeMapping[]) {
  if (left.length !== right.length) {
    return false;
  }

  return left.every(
    (volume, index) =>
      volume.source === right[index]?.source &&
      volume.destination === right[index]?.destination &&
      volume.read_only === right[index]?.read_only,
  );
}

function joinDockerVolumeSourcePath(basePath: string, leaf: string) {
  const separator = basePath.includes("\\") && !basePath.includes("/") ? "\\" : "/";
  return `${basePath.replace(/[\\/]+$/, "")}${separator}${leaf}`;
}

function nextDockerVolumeSourcePath(basePath: string, volumes: DockerContainerVolumeMapping[]) {
  const existingSources = new Set(
    volumes.map((volume) => volume.source.trim()).filter((source) => source !== ""),
  );

  let index = 1;
  while (true) {
    const candidate = joinDockerVolumeSourcePath(basePath, `volume-${index}`);
    if (!existingSources.has(candidate)) {
      return candidate;
    }
    index += 1;
  }
}

type DockerContainerPortSettingsRow = {
  containerPort: string;
  hostPort: string;
  hostIPs: string[];
  indexes: number[];
};

function isDockerPublicHostIP(hostIP: string) {
  const normalized = hostIP.trim().toLowerCase();
  return normalized === "" || normalized === "0.0.0.0" || normalized === "::" || normalized === "[::]";
}

function dockerPortSettingsGroupKey(port: DockerContainerPortMapping) {
  const hostIP = port.host_ip.trim();
  const scope = isDockerPublicHostIP(hostIP) ? "public" : hostIP;
  return `${port.container_port}|${port.host_port}|${scope}`;
}

function getDockerPortSettingsRows(ports: DockerContainerPortMapping[]) {
  const rows: DockerContainerPortSettingsRow[] = [];
  const rowIndexes = new Map<string, number>();

  ports.forEach((port, index) => {
    const key = dockerPortSettingsGroupKey(port);
    const existingIndex = rowIndexes.get(key);
    if (existingIndex == null) {
      rows.push({
        containerPort: port.container_port,
        hostPort: port.host_port,
        hostIPs: [port.host_ip],
        indexes: [index],
      });
      rowIndexes.set(key, rows.length - 1);
      return;
    }

    const row = rows[existingIndex];
    row.hostIPs.push(port.host_ip);
    row.indexes.push(index);
  });

  return rows;
}

function formatDockerPortSettingsBinding(row: DockerContainerPortSettingsRow) {
  if (!row.hostPort) {
    return "Unpublished";
  }

  const uniqueHostIPs = Array.from(new Set(row.hostIPs.map((hostIP) => hostIP.trim())));
  const hasIPv4Public = uniqueHostIPs.some((hostIP) => hostIP === "" || hostIP === "0.0.0.0");
  const hasIPv6Public = uniqueHostIPs.some((hostIP) => hostIP === "::" || hostIP === "[::]");

  if (hasIPv4Public && hasIPv6Public) {
    return `Public IPv4 + IPv6:${row.hostPort}`;
  }

  if (hasIPv4Public) {
    return `0.0.0.0:${row.hostPort}`;
  }

  if (hasIPv6Public) {
    return `:::${row.hostPort}`;
  }

  if (uniqueHostIPs.length === 1 && uniqueHostIPs[0]) {
    return `${uniqueHostIPs[0]}:${row.hostPort}`;
  }

  return row.hostPort;
}

function getDockerPortSettingsRowKey(row: DockerContainerPortSettingsRow) {
  return `${row.containerPort}-${row.indexes.join("-")}`;
}

function clampPercent(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) {
    return null;
  }

  return Math.max(0, Math.min(100, value));
}

function getResourceBarColor(percent: number | null) {
  if (percent == null) {
    return "var(--app-border-strong)";
  }

  if (percent < 70) {
    return "var(--app-ok)";
  }

  if (percent < 90) {
    return "var(--app-warning)";
  }

  return "var(--app-danger)";
}

function formatDockerResourcePercent(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) {
    return "—";
  }

  return value >= 10 ? `${Math.round(value)}%` : `${value.toFixed(1)}%`;
}

function formatDockerMemorySummary(details: DockerContainerDetails | null) {
  const used = details?.memory_usage_bytes;
  const limit = details?.memory_limit_bytes;

  if (used == null && limit == null) {
    return "Live usage unavailable";
  }

  if (used != null && limit != null) {
    return `${formatBytes(used)} of ${formatBytes(limit)}`;
  }

  return formatBytes(used ?? limit ?? 0);
}

function formatDockerPortMapping(port: DockerContainerPortMapping) {
  const containerPort = port.container_port.split("/")[0] || port.container_port;

  if (!port.host_port) {
    return containerPort;
  }

  if (port.public) {
    return `${containerPort} to ${port.host_port} (public)`;
  }

  if (port.host_ip) {
    return `${containerPort} to ${port.host_ip}:${port.host_port}`;
  }

  return `${containerPort} to ${port.host_port}`;
}

function getDockerContainerPortSummary(ports: DockerContainerPortMapping[]) {
  return Array.from(new Set(ports.map((port) => formatDockerPortMapping(port))));
}

function getDockerPublicPorts(container: DockerContainer) {
  return Array.from(
    new Set(
      container.ports
        .filter((port) => port.host_port && (port.public || isDockerPublicHostIP(port.host_ip)))
        .map((port) => port.host_port),
    ),
  );
}

function getDockerDomainTarget(port: string) {
  return `http://127.0.0.1:${port}`;
}

function getDockerContainerDomains(container: DockerContainer, domains: DomainRecord[]) {
  const targets = new Set(getDockerPublicPorts(container).map(getDockerDomainTarget));
  return domains.filter(
    (domain) => domain.kind === "Reverse proxy" && targets.has(domain.target.replace(/\/$/, "")),
  );
}

function formatDockerHost(host: string) {
  const normalized = host.replace(/^\[|\]$/g, "");
  return normalized.includes(":") ? `[${normalized}]` : normalized;
}

function getDockerContainerLinks(ports: DockerContainerPortMapping[], publicIPv4: string) {
  const browserHost = typeof window === "undefined" ? "localhost" : window.location.hostname;
  const links = ports.flatMap((port) => {
    if (!port.host_port) {
      return [];
    }

    const host = isDockerPublicHostIP(port.host_ip) ? publicIPv4 || browserHost : port.host_ip.trim();
    const address = `${formatDockerHost(host || browserHost)}:${port.host_port}`;
    const protocol = port.container_port.split("/")[0] === "443" ? "https" : "http";
    return [{ address, url: `${protocol}://${address}` }];
  });

  return Array.from(new Map(links.map((link) => [link.url, link])).values());
}

function ResourceMeter({
  detail,
  label,
  percent,
}: {
  detail: string;
  label: string;
  percent: number | null;
}) {
  const normalized = clampPercent(percent);

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-sm font-medium text-foreground">{label}</div>
        <div className="text-sm text-muted-foreground">{detail}</div>
      </div>
      <div
        aria-label={`${label} usage`}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={normalized == null ? undefined : Math.round(normalized)}
        className="h-2.5 overflow-hidden rounded-md border border-[var(--app-border)] bg-[var(--app-bg-2)]"
        role="progressbar"
      >
        <div
          className="h-full rounded-[3px] transition-[width,background-color] duration-200"
          style={{
            width: `${normalized ?? 0}%`,
            backgroundColor: getResourceBarColor(normalized),
          }}
        />
      </div>
    </div>
  );
}

function ContainersSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] shadow-[var(--app-shadow)]">
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,0.8fr)_minmax(0,0.85fr)_minmax(110px,0.45fr)_100px] gap-5 border-b border-[var(--app-border)] px-6 py-4 text-sm text-muted-foreground md:grid">
        <div>Name</div>
        <div>Image</div>
        <div>Ports</div>
        <div>Domain</div>
        <div>Status</div>
        <div className="text-right">Actions</div>
      </div>
      {Array.from({ length: 4 }).map((_, index) => (
        <div
          key={index}
          className="grid gap-4 border-b border-[var(--app-border)] px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,0.8fr)_minmax(0,0.85fr)_minmax(110px,0.45fr)_100px] md:gap-5 md:px-6"
        >
          <div className="h-5 w-40 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="h-5 w-52 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="space-y-2">
            <div className="h-5 w-24 animate-pulse rounded bg-[var(--app-surface)]" />
            <div className="h-5 w-32 animate-pulse rounded bg-[var(--app-surface)]" />
          </div>
          <div className="h-5 w-24 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="h-5 w-28 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="flex justify-start gap-2 md:justify-end">
            <div className="h-9 w-9 animate-pulse rounded-md bg-[var(--app-surface)]" />
            <div className="h-9 w-9 animate-pulse rounded-md bg-[var(--app-surface)]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ImagesSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] shadow-[var(--app-shadow)]">
      <div className="hidden grid-cols-[minmax(0,1.2fr)_160px_140px_140px] gap-6 border-b border-[var(--app-border)] px-6 py-4 text-sm text-muted-foreground md:grid">
        <div>Repository</div>
        <div>Tag</div>
        <div>Size</div>
        <div>Created</div>
      </div>
      {Array.from({ length: 4 }).map((_, index) => (
        <div
          key={index}
          className="grid gap-4 border-b border-[var(--app-border)] px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1.2fr)_160px_140px_140px] md:px-6"
        >
          <div className="h-5 w-44 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="h-5 w-20 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="h-5 w-16 animate-pulse rounded bg-[var(--app-surface)]" />
          <div className="h-5 w-24 animate-pulse rounded bg-[var(--app-surface)]" />
        </div>
      ))}
    </div>
  );
}

type EmptyStateProps = {
  title: string;
  description: string;
};

function DockerEmptyState({ title, description }: EmptyStateProps) {
  return (
    <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] px-6 py-10 text-center shadow-[var(--app-shadow)]">
      <div className="max-w-md space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]">
          <Docker className="h-7 w-7" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">{title}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{description}</p>
        </div>
      </div>
    </div>
  );
}

function TabButton({
  active,
  label,
  count,
  onClick,
}: {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      data-active={active}
      onClick={onClick}
      className={cn(
        segmentedTabClassName,
        "h-auto min-w-0 flex-1 justify-between gap-3 px-4 py-3 text-left text-sm",
      )}
    >
      <span className="truncate text-sm font-medium">{label}</span>
      <span
        className={cn(
          "rounded-full px-2 py-0.5 text-xs font-medium",
          active ? "bg-[var(--app-surface)] text-foreground" : "bg-[var(--app-surface)]/70",
        )}
      >
        {count}
      </span>
    </button>
  );
}

function ContainerResourcesPanel({
  container,
  publicIPv4,
  resources,
}: {
  container: DockerContainer;
  publicIPv4: string;
  resources: DockerContainerResourcesState;
}) {
  const cpuPercent = clampPercent(resources.details?.cpu_percent);
  const memoryPercent = clampPercent(resources.details?.memory_percent);
  const portMappings = resources.details?.ports ?? [];
  const portSummary = getDockerContainerPortSummary(portMappings);
  const containerLinks = getDockerContainerLinks(portMappings, publicIPv4);
  const metricsUnavailable = cpuPercent == null && memoryPercent == null;

  return (
    <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="text-sm font-medium text-foreground">Resources</div>
          <div className="text-xs text-muted-foreground">Live usage and runtime details for this container.</div>
        </div>
      </div>

      {resources.error ? (
        <div className="mt-4 rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
          {resources.error}
        </div>
      ) : null}

      {resources.loading && !resources.details ? (
        <div className="mt-4 space-y-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-16 animate-pulse rounded bg-[var(--app-surface)]" />
              <div className="h-4 w-28 animate-pulse rounded bg-[var(--app-surface)]" />
            </div>
            <div className="h-2.5 animate-pulse rounded-md bg-[var(--app-surface)]" />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-12 animate-pulse rounded bg-[var(--app-surface)]" />
              <div className="h-4 w-16 animate-pulse rounded bg-[var(--app-surface)]" />
            </div>
            <div className="h-2.5 animate-pulse rounded-md bg-[var(--app-surface)]" />
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          <ResourceMeter
            detail={formatDockerMemorySummary(resources.details)}
            label="Memory"
            percent={memoryPercent}
          />
          <ResourceMeter
            detail={formatDockerResourcePercent(cpuPercent)}
            label="CPU"
            percent={cpuPercent}
          />
        </div>
      )}

      {metricsUnavailable && !resources.loading && !resources.error ? (
        <div className="mt-4 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 text-xs text-muted-foreground">
          {container.state === "running"
            ? "Live metrics are not available for this container right now."
            : "Live metrics appear when the container is running."}
        </div>
      ) : null}

      <div className="mt-5 space-y-4 border-t border-[var(--app-border)] pt-4">
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Container ID
          </div>
          <div className="break-all font-mono text-sm text-foreground">{container.id}</div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Port mapping
          </div>
          {resources.loading && !resources.details ? (
            <div className="space-y-2">
              <div className="h-4 w-40 animate-pulse rounded bg-[var(--app-surface)]" />
              <div className="h-4 w-32 animate-pulse rounded bg-[var(--app-surface)]" />
            </div>
          ) : resources.error && !resources.details ? (
            <div className="text-sm text-muted-foreground">Port details are unavailable right now.</div>
          ) : portSummary.length > 0 ? (
            <div className="space-y-2">
              {portSummary.map((port) => (
                <div
                  key={port}
                  className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 text-sm text-foreground"
                >
                  {port}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">No published ports.</div>
          )}
        </div>

        {containerLinks.length > 0 ? (
          <div className="space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
              Open in browser
            </div>
            <div className="flex flex-wrap gap-2">
              {containerLinks.map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 font-mono text-sm text-foreground transition-colors hover:border-[var(--app-accent)] hover:text-[var(--app-accent)]"
                  aria-label={`Open ${link.address} in a new tab`}
                  title={`Open ${link.url} in a new tab`}
                >
                  {link.address}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ContainerList({
  containers,
  domains,
  publicIPv4,
  activeContainerID,
  pendingOperation,
  actionErrors,
  expandedContainerID,
  containerLogs,
  containerResources,
  onAction,
  onClearActionError,
  onMenuAction,
  onRename,
  onOpenSettings,
  onConnectDomain,
  onToggleExpandedContainer,
  onClearContainerLogs,
}: {
  containers: DockerContainer[];
  domains: DomainRecord[];
  publicIPv4: string;
  activeContainerID: string | null;
  pendingOperation: DockerContainerOperation | null;
  actionErrors: DockerContainerActionErrors;
  expandedContainerID: string | null;
  containerLogs: DockerContainerLogsState;
  containerResources: DockerContainerResourcesState;
  onAction: (container: DockerContainer, action: DockerContainerAction) => void;
  onClearActionError: (containerID: string) => void;
  onMenuAction: (container: DockerContainer, action: DockerContainerMenuAction) => void;
  onRename: (container: DockerContainer, name: string) => Promise<void>;
  onOpenSettings: (container: DockerContainer) => void;
  onConnectDomain: (container: DockerContainer) => void;
  onToggleExpandedContainer: (container: DockerContainer) => void;
  onClearContainerLogs: (container: DockerContainer) => void;
}) {
  const expandedContainerLogsViewportRef = useRef<HTMLPreElement | null>(null);
  const shouldAutoScrollExpandedLogsRef = useRef(true);
  const [renameState, setRenameState] = useState<{
    id: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    shouldAutoScrollExpandedLogsRef.current = true;
  }, [expandedContainerID]);

  useEffect(() => {
    if (renameState === null) {
      return;
    }

    if (containers.some((container) => container.id === renameState.id)) {
      return;
    }

    setRenameState(null);
  }, [containers, renameState]);

  function handleStartEditing(container: DockerContainer) {
    onClearActionError(container.id);
    setRenameState({ id: container.id, name: getContainerLabel(container) });
  }

  function handleStopEditing() {
    setRenameState(null);
  }

  async function handleRename(container: DockerContainer) {
    if (renameState?.id !== container.id || activeContainerID !== null) {
      return;
    }

    const nextName = renameState.name.trim();
    if (nextName === "" || nextName === getContainerLabel(container) || activeContainerID !== null) {
      return;
    }

    try {
      await onRename(container, nextName);
      handleStopEditing();
    } catch {
      // Keep inline edit mode open so the user can adjust the name.
    }
  }

  useEffect(() => {
    if (expandedContainerID === null || !shouldAutoScrollExpandedLogsRef.current) {
      return;
    }

    const animationFrameID = window.requestAnimationFrame(() => {
      const viewport = expandedContainerLogsViewportRef.current;
      if (!viewport) {
        return;
      }

      viewport.scrollTop = viewport.scrollHeight;
    });

    return () => {
      window.cancelAnimationFrame(animationFrameID);
    };
  }, [expandedContainerID, containerLogs.output]);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] shadow-[var(--app-shadow)]">
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,0.8fr)_minmax(0,0.85fr)_minmax(110px,0.45fr)_100px] items-center gap-5 border-b border-[var(--app-border)] px-6 py-4 text-sm text-muted-foreground md:grid">
        <div className="flex items-center gap-3">
          <ChevronDownIcon className="h-4 w-4 text-muted-foreground/70" />
          <span>Name</span>
        </div>
        <div>Image ↑</div>
        <div>Ports</div>
        <div>Domain</div>
        <div>Status</div>
        <div className="text-right">Actions</div>
      </div>

      {containers.map((container) => {
        const stateMeta = getContainerStateMeta(container.state);
        const portSummary = getDockerContainerPortSummary(container.ports);
        const connectedDomains = getDockerContainerDomains(container, domains);
        const hasPublicPort = getDockerPublicPorts(container).length > 0;
        const busy = activeContainerID === container.id;
        const actions = getContainerActions(container);
        const pendingLabel = busy ? getContainerOperationPendingLabel(pendingOperation) : null;
        const expanded = expandedContainerID === container.id;
        const editing = renameState?.id === container.id;
        const statusBusy =
          busy &&
          (pendingOperation === "start" ||
            pendingOperation === "stop" ||
            pendingOperation === "restart");
        const logRegionID = `docker-container-logs-${container.id}`;
        const actionError = actionErrors[container.id];
        const renameBusy = busy && pendingOperation === "rename";
        const renameDisabled = activeContainerID !== null;
        const renameName = editing ? renameState.name : "";
        const renameUnchanged = renameName.trim() === "" || renameName.trim() === getContainerLabel(container);
        const settingsBusy = busy && pendingOperation === "settings";

        return (
          <div
            key={container.id || `${container.name}-${container.image}`}
            className="border-b border-[var(--app-border)] last:border-b-0"
          >
            <div className="grid gap-4 px-4 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,0.8fr)_minmax(0,0.85fr)_minmax(110px,0.45fr)_100px] md:gap-5 md:px-6 md:py-4">
              <div className="group/name space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                  Name
                </div>
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={logRegionID}
                    aria-label={`${expanded ? "Collapse" : "Expand"} logs for ${getContainerLabel(container)}`}
                    title={`${expanded ? "Collapse" : "Expand"} logs for ${getContainerLabel(container)}`}
                    onClick={() => {
                      onToggleExpandedContainer(container);
                    }}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--app-surface)] hover:text-foreground"
                  >
                    <ChevronDownIcon
                      className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")}
                    />
                  </button>
                  <div className="flex min-w-0 items-center gap-2">
                    {editing ? (
                      <>
                        <Input
                          autoFocus
                          value={renameName}
                          onChange={(event) => {
                            setRenameState((current) =>
                              current && current.id === container.id
                                ? { ...current, name: event.target.value }
                                : current,
                            );
                          }}
                          onFocus={(event) => {
                            event.currentTarget.select();
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              void handleRename(container);
                            }
                            if (event.key === "Escape" && !renameBusy) {
                              event.preventDefault();
                              handleStopEditing();
                            }
                          }}
                          className="h-9"
                          disabled={renameBusy}
                          aria-invalid={actionError ? true : undefined}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                          disabled={renameBusy || renameUnchanged}
                          aria-label={`Save new name for ${getContainerLabel(container)}`}
                          title={`Save new name for ${getContainerLabel(container)}`}
                          onClick={() => {
                            void handleRename(container);
                          }}
                        >
                          {renameBusy ? (
                            <LoaderCircle className="h-4 w-4 animate-spin" />
                          ) : (
                            <Check className="h-4 w-4" />
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                          disabled={renameBusy}
                          aria-label={`Cancel renaming ${getContainerLabel(container)}`}
                          title={`Cancel renaming ${getContainerLabel(container)}`}
                          onClick={() => {
                            handleStopEditing();
                          }}
                        >
                          <XIcon className="h-4 w-4" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-controls={logRegionID}
                          title={`${expanded ? "Collapse" : "Expand"} logs for ${getContainerLabel(container)}`}
                          onClick={() => {
                            onToggleExpandedContainer(container);
                          }}
                          className="min-w-0 truncate text-left text-[15px] font-medium text-foreground hover:text-[var(--app-accent)]"
                        >
                          {getContainerLabel(container)}
                        </button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={renameDisabled}
                          className="h-8 w-8 shrink-0 rounded-md text-muted-foreground opacity-0 transition-opacity pointer-events-none hover:text-foreground group-hover/name:opacity-100 group-hover/name:pointer-events-auto group-focus-within/name:opacity-100 group-focus-within/name:pointer-events-auto"
                          aria-label={`Rename ${getContainerLabel(container)}`}
                          title={`Rename ${getContainerLabel(container)}`}
                          onClick={() => {
                            handleStartEditing(container);
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                  Image
                </div>
                <div className="flex min-w-0 items-center gap-2.5 text-[15px] text-foreground">
                  <Docker className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{container.image}</span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                  Ports
                </div>
                {portSummary.length > 0 ? (
                  <div className="space-y-1">
                    {portSummary.slice(0, 2).map((port) => (
                      <div
                        key={port}
                        className="truncate text-sm text-foreground"
                        title={port}
                      >
                        {port}
                      </div>
                    ))}
                    {portSummary.length > 2 ? (
                      <div className="text-xs text-muted-foreground">+{portSummary.length - 2} more</div>
                    ) : null}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">No ports</div>
                )}
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                  Domain
                </div>
                {connectedDomains.length > 0 ? (
                  <div className="space-y-1">
                    {connectedDomains.slice(0, 2).map((domain) => (
                      <a
                        key={domain.id}
                        href={`https://${domain.hostname}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-w-0 items-center gap-1.5 text-sm text-foreground hover:text-[var(--app-accent)]"
                      >
                        <World className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{domain.hostname}</span>
                      </a>
                    ))}
                    {connectedDomains.length > 2 ? (
                      <div className="text-xs text-muted-foreground">+{connectedDomains.length - 2} more</div>
                    ) : null}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">Not connected</div>
                )}
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                  Status
                </div>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="h-auto w-fit max-w-full justify-start px-0 py-0 text-[15px] font-medium text-foreground hover:bg-transparent hover:text-foreground"
                      title={container.status}
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        {statusBusy ? (
                          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
                        ) : (
                          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${stateMeta.dotClassName}`} />
                        )}
                        <span className="truncate">{pendingLabel || stateMeta.label}</span>
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    className="w-40 border-[var(--app-border)] bg-[var(--app-surface)] p-1 text-[var(--app-text)] shadow-[0_12px_30px_rgba(15,23,42,0.16)]"
                  >
                    {actions.map((action) => {
                      const Icon = action.icon;

                      return (
                        <DropdownMenuItem
                          key={action.key}
                          onSelect={() => {
                            onAction(container, action.key);
                          }}
                        >
                          <Icon className="h-4 w-4" />
                          {action.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                  Actions
                </div>
                <div className="flex items-center gap-1 md:justify-end">
                  {editing ? null : (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        className="h-9 w-9 rounded-md text-muted-foreground hover:text-foreground"
                        aria-label={`Open settings for ${getContainerLabel(container)}`}
                        title={`Open settings for ${getContainerLabel(container)}`}
                        onClick={() => {
                          onOpenSettings(container);
                        }}
                      >
                        {settingsBusy ? (
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                        ) : (
                          <Adjustments className="h-4 w-4" />
                        )}
                      </Button>
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={busy}
                            className="h-9 w-9 rounded-md text-muted-foreground hover:text-foreground"
                            aria-label={`Open more options for ${getContainerLabel(container)}`}
                            title={`Open more options for ${getContainerLabel(container)}`}
                        >
                            {busy && !statusBusy ? (
                              <LoaderCircle className="h-4 w-4 animate-spin" />
                            ) : (
                              <DotsVertical className="h-4 w-4" />
                            )}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="w-52 border-[var(--app-border)] bg-[var(--app-surface)] p-1 text-[var(--app-text)] shadow-[0_12px_30px_rgba(15,23,42,0.16)]"
                        >
                          <DropdownMenuItem
                            disabled={!hasPublicPort}
                            onSelect={() => {
                              onConnectDomain(container);
                            }}
                          >
                            <World className="h-4 w-4" />
                            Connect Domain
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => {
                              onMenuAction(container, "recreate");
                            }}
                          >
                            <RotateCcw className="h-4 w-4" />
                            Recreate
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              onMenuAction(container, "snapshot");
                            }}
                          >
                            <Download className="h-4 w-4" />
                            Download Snapshot
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              onMenuAction(container, "save-image");
                            }}
                          >
                            <HardDrive className="h-4 w-4" />
                            Save as Image
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              onMenuAction(container, "delete");
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </div>
              </div>
            </div>

            {actionError ? (
              <div className="px-4 pb-4 md:px-6">
                <div className="whitespace-pre-wrap rounded-xl border border-[var(--app-danger)]/30 bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-[var(--app-danger)]">
                  {actionError}
                </div>
              </div>
            ) : null}

            {expanded ? (
              <div id={logRegionID} className="border-t border-[var(--app-border)] bg-[var(--app-surface)]/55 px-4 py-4 md:px-6">
                <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
                  <div className="min-w-0 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] p-4 sm:p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="text-sm font-medium text-foreground">Console Log</div>
                        <div className="text-xs text-muted-foreground">
                          Last 200 lines from `docker logs --tail 200 {getContainerLabel(container)}`.
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={containerLogs.loading || containerLogs.refreshing}
                          onClick={() => {
                            onClearContainerLogs(container);
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                          Clear logs
                        </Button>
                      </div>
                    </div>

                    {containerLogs.error ? (
                      <div className="mt-4 rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
                        {containerLogs.error}
                      </div>
                    ) : null}

                    {containerLogs.loading && !containerLogs.output ? (
                      <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] px-4 py-4 text-sm text-muted-foreground">
                        <LoaderCircle className="h-4 w-4 animate-spin" />
                        Loading logs...
                      </div>
                    ) : null}

                    {!containerLogs.loading && !containerLogs.output && !containerLogs.error ? (
                      <div className="mt-4 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] px-4 py-4 text-sm text-muted-foreground">
                        No logs were returned for this container.
                      </div>
                    ) : null}

                    {containerLogs.output ? (
                      <div className="mt-4 overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)]">
                        <pre
                          ref={expanded ? expandedContainerLogsViewportRef : null}
                          onScroll={(event) => {
                            const viewport = event.currentTarget;
                            shouldAutoScrollExpandedLogsRef.current =
                              viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 24;
                          }}
                          className="max-h-[360px] overflow-auto p-5 font-mono text-xs leading-5 whitespace-pre-wrap break-words text-[var(--app-text)] sm:p-6"
                        >
                          {containerLogs.output}
                        </pre>
                      </div>
                    ) : null}
                  </div>

                  <ContainerResourcesPanel
                    container={container}
                    publicIPv4={publicIPv4}
                    resources={containerResources}
                  />
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

type DockerHubImageSearchState = {
  query: string;
  trimmedQuery: string;
  results: DockerHubImage[];
  loading: boolean;
  error: string | null;
  setQuery: (value: string) => void;
  setError: (value: string | null) => void;
};

function useDockerHubImageSearch(open: boolean): DockerHubImageSearchState {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DockerHubImage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIDRef = useRef(0);
  const trimmedQuery = query.trim();

  useEffect(() => {
    requestIDRef.current += 1;
    setQuery("");
    setResults([]);
    setLoading(false);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    if (trimmedQuery.length === 0 || trimmedQuery.length < 2) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }

    const requestID = requestIDRef.current + 1;
    requestIDRef.current = requestID;
    setLoading(true);
    setError(null);

    const timeoutID = window.setTimeout(async () => {
      try {
        const nextResults = await searchDockerHubImages(trimmedQuery);
        if (requestIDRef.current !== requestID) {
          return;
        }

        setResults(nextResults);
      } catch (searchError) {
        if (requestIDRef.current !== requestID) {
          return;
        }

        setResults([]);
        setError(getErrorMessage(searchError, "Failed to search Docker Hub."));
      } finally {
        if (requestIDRef.current === requestID) {
          setLoading(false);
        }
      }
    }, 250);

    return () => {
      window.clearTimeout(timeoutID);
    };
  }, [open, trimmedQuery]);

  return {
    query,
    trimmedQuery,
    results,
    loading,
    error,
    setQuery,
    setError,
  };
}

type DockerHubImageResultsProps = {
  trimmedQuery: string;
  results: DockerHubImage[];
  loading: boolean;
  busyImage: string | null;
  disabled: boolean;
  actionLabel: string;
  busyLabel: string;
  onAction: (image: string) => void;
};

function DockerHubImageResults({
  trimmedQuery,
  results,
  loading,
  busyImage,
  disabled,
  actionLabel,
  busyLabel,
  onAction,
}: DockerHubImageResultsProps) {
  return (
    <section className="overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] shadow-[var(--app-shadow)]">
      <div className="flex items-center gap-2 border-b border-[var(--app-border)] px-4 py-3 text-sm text-muted-foreground">
        <Docker className="h-4 w-4" />
        <span>Docker Hub results</span>
      </div>

      <div className="max-h-[420px] overflow-y-auto">
        {loading ? (
          <div className="flex items-center gap-2 px-4 py-5 text-sm text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" />
            Searching Docker Hub...
          </div>
        ) : trimmedQuery.length < 2 ? (
          <div className="px-4 py-5 text-sm text-muted-foreground">Enter at least 2 characters to search Docker Hub.</div>
        ) : results.length === 0 ? (
          <div className="px-4 py-5 text-sm text-muted-foreground">No images matched "{trimmedQuery}".</div>
        ) : (
          <div className="divide-y divide-[var(--app-border)]">
            {results.map((result) => {
              const busy = busyImage === result.name;

              return (
                <div key={result.name} className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto]">
                  <div className="min-w-0 space-y-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <div className="truncate text-sm font-medium text-foreground" title={result.name}>
                        {result.name}
                      </div>
                      {result.is_official ? (
                        <span className="rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          Official
                        </span>
                      ) : null}
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <span>{result.star_count.toLocaleString()}</span>
                        <Star className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <p className="text-sm leading-6 text-muted-foreground">
                      {result.description || "No Docker Hub description was provided for this image."}
                    </p>
                    <div className="font-mono text-[12px] text-muted-foreground">docker pull {result.name}</div>
                  </div>

                  <div className="flex items-start md:justify-end">
                    <Button
                      type="button"
                      size="sm"
                      disabled={disabled}
                      onClick={() => {
                        onAction(result.name);
                      }}
                    >
                      {busy ? (
                        <>
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                          {busyLabel}
                        </>
                      ) : (
                        actionLabel
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

type ImageListProps = {
  images: DockerImage[];
  activeImageReference: string | null;
  createdImageReference: string | null;
  pendingOperation: DockerImageOperation | null;
  disabled: boolean;
  onCreateContainer: (image: DockerImage) => void;
  onDelete: (image: DockerImage) => void;
};

function ImageList({
  images,
  activeImageReference,
  createdImageReference,
  pendingOperation,
  disabled,
  onCreateContainer,
  onDelete,
}: ImageListProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] shadow-[var(--app-shadow)]">
      <div className="hidden grid-cols-[minmax(0,1.2fr)_160px_140px_140px_auto] items-center gap-6 border-b border-[var(--app-border)] px-6 py-5 text-sm text-muted-foreground md:grid">
        <div className="flex items-center gap-3">
          <Package className="h-4 w-4 text-muted-foreground/70" />
          <span>Repository</span>
        </div>
        <div>Tag</div>
        <div>Size</div>
        <div>Created</div>
        <div className="text-right">Actions</div>
      </div>

      {images.map((image) => {
        const repository = image.repository || "<none>";
        const tag = image.tag || "<none>";
        const imageReference = getDockerImageReference(image);
        const busy = activeImageReference === imageReference;
        const createBusy = busy && pendingOperation === "create";
        const createDone = createdImageReference === imageReference;
        const deleteBusy = busy && pendingOperation === "delete";

        return (
          <div
            key={`${image.id}-${repository}-${tag}`}
            className="grid gap-4 border-b border-[var(--app-border)] px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1.2fr)_160px_140px_140px_auto] md:px-6 md:py-5"
          >
            <div className="space-y-1">
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                Repository
              </div>
              <div className="flex min-w-0 items-center gap-2.5 text-[15px] text-foreground">
                <Package className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{repository}</span>
              </div>
              <div className="truncate font-mono text-[12px] text-muted-foreground">{imageReference}</div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                Tag
              </div>
              <div className="truncate text-[15px] text-foreground">{tag}</div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                Size
              </div>
              <div className="truncate text-[15px] text-foreground">{image.size || "—"}</div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground md:hidden">
                Created
              </div>
              <div className="truncate text-[15px] text-foreground">{image.created_since || "—"}</div>
            </div>

            <div className="flex flex-wrap items-center gap-2 md:justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  onCreateContainer(image);
                }}
              >
                {createBusy ? (
                  <>
                    <ActionFeedbackIcon busy icon={Plus} className="h-4 w-4" />
                    Creating...
                  </>
                ) : (
                  <>
                    <ActionFeedbackIcon done={createDone} icon={Plus} className="h-4 w-4" />
                    {createDone ? "Created" : "Create container"}
                  </>
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  onDelete(image);
                }}
              >
                {deleteBusy ? (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Delete
                  </>
                )}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type DockerContainerSettingsDialogProps = {
  open: boolean;
  container: DockerContainer | null;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (
    container: DockerContainer,
    ports: DockerContainerPortMapping[],
    environment: EnvironmentVariable[],
    volumes: DockerContainerVolumeMapping[],
    options: { auto_start?: boolean; cpu_limit?: number; memory_limit_bytes?: number },
  ) => Promise<void>;
  onContainerChanged: (container: DockerContainer) => void;
};

function DockerContainerSettingsDialog({
  open,
  container,
  saving,
  onOpenChange,
  onSave,
  onContainerChanged,
}: DockerContainerSettingsDialogProps) {
  const [settings, setSettings] = useState<DockerContainerSettings | null>(null);
  const [autoStart, setAutoStart] = useState(false);
  const [ports, setPorts] = useState<DockerContainerPortMapping[]>([]);
  const [environment, setEnvironment] = useState<EnvironmentVariable[]>([]);
  const [volumes, setVolumes] = useState<DockerContainerVolumeMapping[]>([]);
  const [cpuLimit, setCPULimit] = useState("");
  const [memoryLimit, setMemoryLimit] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [uploadingVolumeIndex, setUploadingVolumeIndex] = useState<number | null>(null);
  const requestIDRef = useRef(0);
  const cpuLimitValue = Number(cpuLimit);
  const memoryLimitBytes = Math.round(Number(memoryLimit) * 1048576);

  useEffect(() => {
    requestIDRef.current += 1;

    if (!open || !container) {
      setSettings(null);
      setAutoStart(false);
      setPorts([]);
      setEnvironment([]);
      setVolumes([]);
      setLoading(false);
      setError(null);
      setFieldErrors({});
      setUploadingVolumeIndex(null);
      return;
    }

    const requestID = requestIDRef.current;
    setSettings(null);
    setAutoStart(false);
    setPorts([]);
    setEnvironment([]);
    setVolumes([]);
    setLoading(true);
    setError(null);
    setFieldErrors({});

    void (async () => {
      try {
        const nextSettings = await fetchDockerContainerSettings(container.id);
        if (requestIDRef.current !== requestID) {
          return;
        }

        setSettings(nextSettings);
        setAutoStart(nextSettings.auto_start);
        setPorts(nextSettings.ports);
        setEnvironment(nextSettings.environment);
        setVolumes(nextSettings.volumes);
        setCPULimit(nextSettings.cpu_limit ? String(nextSettings.cpu_limit) : "");
        setMemoryLimit(nextSettings.memory_limit_bytes ? String(nextSettings.memory_limit_bytes / 1048576) : "");
      } catch (loadError) {
        if (requestIDRef.current !== requestID) {
          return;
        }

        setError(getErrorMessage(loadError, `Failed to load settings for ${getContainerLabel(container)}.`));
      } finally {
        if (requestIDRef.current === requestID) {
          setLoading(false);
        }
      }
    })();
  }, [container, open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!container || loading || saving) {
      return;
    }

    setError(null);
    setFieldErrors({});

    try {
      await onSave(
        container,
        ports.map((port) => ({
          ...port,
          host_port: port.host_port.trim(),
        })),
        environment
          .filter((variable) => variable.key.trim() !== "" || variable.value.trim() !== "")
          .map((variable) => ({
            key: variable.key.trim(),
            value: variable.value,
          })),
        volumes
          .filter((volume) => volume.source.trim() !== "" || volume.destination.trim() !== "")
          .map((volume) => ({
            source: volume.source.trim(),
            destination: volume.destination.trim(),
            read_only: volume.read_only,
          })),
        {
          auto_start: autoStart !== settings?.auto_start ? autoStart : undefined,
          cpu_limit: cpuLimitValue !== settings?.cpu_limit ? cpuLimitValue : undefined,
          memory_limit_bytes: memoryLimitBytes !== settings?.memory_limit_bytes ? memoryLimitBytes : undefined,
        },
      );
    } catch (saveError) {
      const dockerError = saveError as DockerApiError;
      setFieldErrors(dockerError.fieldErrors ?? {});
      setError(getErrorMessage(saveError, `Failed to save settings for ${getContainerLabel(container)}.`));
    }
  }

  async function handleVolumeUpload(index: number, file: File) {
    if (!container || uploadingVolumeIndex !== null || saving) return;

    const source = volumes[index]?.source.trim();
    if (!source) return;
    setUploadingVolumeIndex(index);
    setError(null);
    try {
      const nextContainer = await uploadDockerVolumeData(container.id, source, file);
      onContainerChanged(nextContainer);
      toast.success(`Replaced volume data and restarted ${getContainerLabel(nextContainer)}.`);
    } catch (uploadError) {
      const message = getErrorMessage(uploadError, `Failed to upload volume data for ${getContainerLabel(container)}.`);
      setError(message);
      toast.error(message);
    } finally {
      setUploadingVolumeIndex(null);
    }
  }

  const dirty = settings
    ? autoStart !== settings.auto_start ||
      !sameDockerPortMappings(ports, settings.ports) ||
      !sameEnvironmentVariables(environment, settings.environment) ||
      !sameDockerVolumeMappings(volumes, settings.volumes) ||
      cpuLimitValue !== settings.cpu_limit ||
      memoryLimitBytes !== settings.memory_limit_bytes
    : false;
  const canSave = !loading && !saving && uploadingVolumeIndex === null && container !== null && settings !== null && dirty;
  const portRows = getDockerPortSettingsRows(ports);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && (saving || uploadingVolumeIndex !== null)) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="gap-4 sm:max-w-2xl" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>Container settings</DialogTitle>
          <DialogDescription>
            Change auto-start, resource limits, published ports, environment variables, and volume mappings for{" "}
            {container ? getContainerLabel(container) : "this container"}. Saving recreates the container with the new
            configuration.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <div className="rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
              {error}
            </div>
          ) : null}

          {settings?.publish_all_ports ? (
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-3 text-sm text-muted-foreground">
              This container is using Docker&apos;s publish-all-ports behavior. Saving here switches it to explicit port
              mappings.
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] px-4 py-4 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Loading container settings...
            </div>
          ) : null}

          {!loading && settings ? (
            <div className="flex items-start justify-between gap-3 border-b border-[var(--app-border)] pb-3">
              <div className="space-y-0.5">
                <label htmlFor="docker_auto_start" className="text-sm font-medium">
                  Auto-start on system start
                </label>
                <p className="text-xs text-muted-foreground">
                  Start this container automatically when the system or FlowPanel starts, even if it was stopped or paused.
                </p>
              </div>
              <Switch
                id="docker_auto_start"
                checked={autoStart}
                disabled={saving || uploadingVolumeIndex !== null}
                onCheckedChange={(checked) => {
                  setError(null);
                  setAutoStart(checked);
                }}
              />
            </div>
          ) : null}

          {!loading && settings ? (
            <section className="space-y-2 border-b border-[var(--app-border)] pb-3">
              <h3 className="text-sm font-medium">Resource limits</h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="docker_cpu_limit" className="text-xs text-muted-foreground">CPU cores</label>
                  <Input
                    id="docker_cpu_limit"
                    type="number"
                    min="0.01"
                    step="any"
                    placeholder="Unlimited"
                    value={cpuLimit}
                    disabled={saving || uploadingVolumeIndex !== null}
                    aria-invalid={Boolean(fieldErrors.cpu_limit)}
                    onChange={(event) => {
                      setError(null);
                      setCPULimit(event.target.value);
                      setFieldErrors((current) => ({ ...current, cpu_limit: "" }));
                    }}
                  />
                  <FieldError message={fieldErrors.cpu_limit} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="docker_memory_limit" className="text-xs text-muted-foreground">RAM (MiB)</label>
                  <Input
                    id="docker_memory_limit"
                    type="number"
                    min="6"
                    max={Math.floor(Number.MAX_SAFE_INTEGER / 1048576)}
                    step="any"
                    placeholder="Unlimited"
                    value={memoryLimit}
                    disabled={saving || uploadingVolumeIndex !== null}
                    aria-invalid={Boolean(fieldErrors.memory_limit_bytes)}
                    onChange={(event) => {
                      setError(null);
                      setMemoryLimit(event.target.value);
                      setFieldErrors((current) => ({ ...current, memory_limit_bytes: "" }));
                    }}
                  />
                  <FieldError message={fieldErrors.memory_limit_bytes} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Leave blank for unlimited. 1 CPU equals one core; 1024 MiB equals 1 GiB.
                Setting a RAM limit disables swap and can stop the container if exceeded. Leave capacity for server services.
              </p>
            </section>
          ) : null}

          {!loading && settings && portRows.length === 0 ? (
            <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] px-4 py-4 text-sm text-muted-foreground">
              No configurable ports were detected for this container.
            </div>
          ) : null}

          {!loading && portRows.length > 0 ? (
            <div className="space-y-3">
              {portRows.map((row, index) => {
                const fieldNames = row.indexes.map((portIndex) => `ports[${portIndex}].host_port`);
                const fieldError = fieldNames.map((name) => fieldErrors[name]).find(Boolean);
                const hostTarget = formatDockerPortSettingsBinding(row);

                return (
                  <section
                    key={getDockerPortSettingsRowKey(row)}
                    className="rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] p-4"
                  >
                    <div className="grid gap-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-foreground">Container port</label>
                        <div className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2 text-sm text-foreground">
                          {row.containerPort}
                        </div>
                        <p className="text-xs text-muted-foreground">Current binding: {hostTarget}</p>
                      </div>

                      <div className="space-y-2">
                        <label htmlFor={`docker-port-${index}`} className="text-sm font-medium text-foreground">
                          Host port
                        </label>
                        <Input
                          id={`docker-port-${index}`}
                          inputMode="numeric"
                          value={row.hostPort}
                          onChange={(event) => {
                            const value = event.target.value.replace(/[^\d]/g, "");
                            setPorts((current) =>
                              current.map((item, itemIndex) =>
                                row.indexes.includes(itemIndex) ? { ...item, host_port: value } : item,
                              ),
                            );
                            setFieldErrors((current) => {
                              const nextErrors = { ...current };
                              let changed = false;
                              for (const fieldName of fieldNames) {
                                if (!(fieldName in nextErrors)) {
                                  continue;
                                }
                                delete nextErrors[fieldName];
                                changed = true;
                              }
                              if (!changed) {
                                return current;
                              }
                              return nextErrors;
                            });
                          }}
                          placeholder="8080"
                          autoComplete="off"
                          disabled={saving}
                          aria-invalid={fieldError ? true : undefined}
                        />
                        <p className="text-xs text-muted-foreground">
                          Leave empty to keep this port unpublished.
                        </p>
                        <FieldError message={fieldError} />
                      </div>
                    </div>
                  </section>
                );
              })}
            </div>
          ) : null}

          {!loading && settings ? (
            <DockerVolumeMappingsEditor
              title="Volume mappings"
              description="FlowPanel stores declared volumes under data/docker_volumes. Uploading a ZIP deletes all current data in that source, extracts the ZIP, fixes permissions, and restarts the container."
              volumes={volumes}
              fieldErrors={fieldErrors}
              fieldNamePrefix="volumes"
              inputIdPrefix="docker_volume"
              emptyMessage="No volume mappings were detected for this container."
              disabled={saving || uploadingVolumeIndex !== null}
              uploadingIndex={uploadingVolumeIndex}
              onUpload={handleVolumeUpload}
              onAdd={() => {
                setError(null);
                setFieldErrors({});
                setVolumes((current) => [
                  ...current,
                  {
                    ...emptyDockerVolumeMapping,
                    source: settings?.volume_source_base_path
                      ? nextDockerVolumeSourcePath(settings.volume_source_base_path, current)
                      : "",
                  },
                ]);
              }}
              onRemove={(index) => {
                setError(null);
                setFieldErrors({});
                setVolumes((current) => current.filter((_, currentIndex) => currentIndex !== index));
              }}
              onSourceChange={(index, value) => {
                setError(null);
                setFieldErrors((current) => {
                  const next = { ...current };
                  delete next.volumes;
                  delete next[`volumes[${index}].source`];
                  return next;
                });
                setVolumes((current) =>
                  current.map((volume, currentIndex) =>
                    currentIndex === index ? { ...volume, source: value } : volume,
                  ),
                );
              }}
              onDestinationChange={(index, value) => {
                setError(null);
                setFieldErrors((current) => {
                  const next = { ...current };
                  delete next.volumes;
                  delete next[`volumes[${index}].destination`];
                  return next;
                });
                setVolumes((current) =>
                  current.map((volume, currentIndex) =>
                    currentIndex === index ? { ...volume, destination: value } : volume,
                  ),
                );
              }}
            />
          ) : null}

          {!loading && settings ? (
            <EnvironmentVariablesEditor
              title="Environment variables"
              description="These values are stored in plain text and passed to the recreated container."
              variables={environment}
              fieldErrors={fieldErrors}
              fieldNamePrefix="environment"
              inputIdPrefix="docker_env"
              emptyMessage="No environment variables were detected for this container."
              disabled={saving}
              onAdd={() => {
                setError(null);
                setFieldErrors({});
                setEnvironment((current) => [...current, { ...emptyEnvironmentVariable }]);
              }}
              onRemove={(index) => {
                setError(null);
                setFieldErrors({});
                setEnvironment((current) => current.filter((_, currentIndex) => currentIndex !== index));
              }}
              onKeyChange={(index, value) => {
                setError(null);
                setFieldErrors((current) => {
                  const next = { ...current };
                  delete next.environment;
                  delete next[`environment[${index}].key`];
                  return next;
                });
                setEnvironment((current) =>
                  current.map((variable, currentIndex) =>
                    currentIndex === index ? { ...variable, key: value } : variable,
                  ),
                );
              }}
              onValueChange={(index, value) => {
                setError(null);
                setFieldErrors((current) => {
                  const next = { ...current };
                  delete next.environment;
                  delete next[`environment[${index}].value`];
                  return next;
                });
                setEnvironment((current) =>
                  current.map((variable, currentIndex) =>
                    currentIndex === index ? { ...variable, value } : variable,
                  ),
                );
              }}
            />
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving || uploadingVolumeIndex !== null}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              {saving ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Adjustments className="h-4 w-4" />
                  Save settings
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type AddDockerContainerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (container: DockerContainer) => void;
};

function AddDockerContainerDialog({
  open,
  onOpenChange,
  onCreated,
}: AddDockerContainerDialogProps) {
  const { query, trimmedQuery, results, loading, error, setQuery, setError } = useDockerHubImageSearch(open);
  const [creatingImage, setCreatingImage] = useState<string | null>(null);

  useEffect(() => {
    setCreatingImage(null);
  }, [open]);

  async function handleCreate(image: string) {
    if (creatingImage !== null) {
      return;
    }

    const target = image.trim();
    if (target === "") {
      return;
    }

    setCreatingImage(target);
    setError(null);

    try {
      const container = await createDockerContainer({ image: target });
      onCreated(container);
      onOpenChange(false);
    } catch (createError) {
      const message = getErrorMessage(createError, `Failed to create a container from ${target}.`);
      setError(message);
      toast.error(message);
    } finally {
      setCreatingImage(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && creatingImage !== null) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="gap-4 sm:max-w-3xl" showCloseButton={creatingImage === null}>
        <DialogHeader>
          <DialogTitle>Add Container</DialogTitle>
          <DialogDescription>
            Enter an exact image reference or search Docker Hub. FlowPanel pulls the image first if it is
            missing locally, publishes declared ports from host port 32770 upward, and stores declared Docker
            volumes under data/docker_volumes. Host ports remain editable in Settings.
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-3">
          <label htmlFor="docker-image-search" className="text-sm font-medium text-foreground">
            Image reference or Docker Hub search
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="docker-image-search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && trimmedQuery !== "") {
                  event.preventDefault();
                  void handleCreate(trimmedQuery);
                }
              }}
              placeholder="Enter ghcr.io/browserless/chromium or search nginx..."
              className="pl-9"
              autoComplete="off"
              disabled={creatingImage !== null}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--app-border)] pt-3">
            <p className="text-sm text-muted-foreground">
              Create directly from an exact registry reference, even when it is not in Docker Hub results.
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={creatingImage !== null || trimmedQuery === ""}
              onClick={() => {
                void handleCreate(trimmedQuery);
              }}
            >
              {creatingImage === trimmedQuery && trimmedQuery !== "" ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  Create from reference
                </>
              )}
            </Button>
          </div>
        </section>

        {error ? (
          <div className="whitespace-pre-wrap rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
            {error}
          </div>
        ) : null}

        <DockerHubImageResults
          trimmedQuery={trimmedQuery}
          results={results}
          loading={loading}
          busyImage={creatingImage}
          disabled={creatingImage !== null}
          actionLabel="Create Container"
          busyLabel="Creating..."
          onAction={(image) => {
            void handleCreate(image);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

type PullDockerImageDialogProps = {
  open: boolean;
  busyImage: string | null;
  onOpenChange: (open: boolean) => void;
  onPull: (image: string) => Promise<void>;
};

function PullDockerImageDialog({
  open,
  busyImage,
  onOpenChange,
  onPull,
}: PullDockerImageDialogProps) {
  const { query, trimmedQuery, results, loading, error, setQuery, setError } = useDockerHubImageSearch(open);

  async function handlePull(image: string) {
    if (busyImage !== null) {
      return;
    }

    const target = image.trim();
    if (target === "") {
      return;
    }

    setError(null);

    try {
      await onPull(target);
      onOpenChange(false);
    } catch (pullError) {
      setError(getErrorMessage(pullError, `Failed to pull Docker image ${target}.`));
    }
  }

  const exactPullBusy = busyImage === trimmedQuery && trimmedQuery !== "";

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busyImage !== null) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="gap-4 sm:max-w-3xl" showCloseButton={busyImage === null}>
        <DialogHeader>
          <DialogTitle>Pull Image</DialogTitle>
          <DialogDescription>
            Pull an image onto this node before creating any containers. Enter an exact image reference or search
            Docker Hub and pull one of the results.
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-3">
          <label htmlFor="docker-pull-image-search" className="text-sm font-medium text-foreground">
            Image reference or Docker Hub search
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="docker-pull-image-search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Enter redis:7 or search nginx, postgres, rabbitmq..."
              className="pl-9"
              autoComplete="off"
              disabled={busyImage !== null}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] px-4 py-3">
            <p className="text-sm text-muted-foreground">
              Pull exact image references directly, even when they do not appear in Docker Hub search results.
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={busyImage !== null || trimmedQuery === ""}
              onClick={() => {
                void handlePull(trimmedQuery);
              }}
            >
              {exactPullBusy ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Pulling...
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" />
                  Pull {trimmedQuery !== "" ? `"${trimmedQuery}"` : "image"}
                </>
              )}
            </Button>
          </div>
        </section>

        {error ? (
          <div className="rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
            {error}
          </div>
        ) : null}

        <DockerHubImageResults
          trimmedQuery={trimmedQuery}
          results={results}
          loading={loading}
          busyImage={busyImage}
          disabled={busyImage !== null}
          actionLabel="Pull Image"
          busyLabel="Pulling..."
          onAction={(image) => {
            void handlePull(image);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

type SaveDockerContainerImageDialogProps = {
  open: boolean;
  container: DockerContainer | null;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (image: string) => Promise<void>;
};

function SaveDockerContainerImageDialog({
  open,
  container,
  saving,
  onOpenChange,
  onSave,
}: SaveDockerContainerImageDialogProps) {
  const [image, setImage] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !container) {
      setImage("");
      setError(null);
      return;
    }

    setImage(getSuggestedDockerImageName(container));
    setError(null);
  }, [container, open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!container || saving) {
      return;
    }

    const trimmedImage = image.trim();
    if (trimmedImage === "") {
      setError("Image name is required.");
      return;
    }

    setError(null);

    try {
      await onSave(trimmedImage);
    } catch (saveError) {
      setError(getErrorMessage(saveError, `Failed to save ${getContainerLabel(container)} as an image.`));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && saving) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="gap-4 sm:max-w-lg" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>Save as Image</DialogTitle>
          <DialogDescription>
            Save the current filesystem state of {container ? getContainerLabel(container) : "this container"} as a
            new Docker image.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="docker-save-image-name" className="text-sm font-medium text-foreground">
              Image name
            </label>
            <Input
              id="docker-save-image-name"
              value={image}
              onChange={(event) => {
                setImage(event.target.value);
              }}
              placeholder="my-app:snapshot"
              autoComplete="off"
              disabled={saving}
            />
            <p className="text-xs text-muted-foreground">Use a Docker image reference like `my-app:snapshot`.</p>
          </div>

          {error ? (
            <div className="rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
              {error}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <HardDrive className="h-4 w-4" />
                  Save Image
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConnectDockerDomainDialog({
  container,
  domains,
  onOpenChange,
  onCreated,
}: {
  container: DockerContainer | null;
  domains: DomainRecord[];
  onOpenChange: (open: boolean) => void;
  onCreated: (domain: DomainRecord) => void;
}) {
  const ports = container ? getDockerPublicPorts(container) : [];
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setHostname("");
    setPort(ports[0] ?? "");
    setFieldError(null);
    setError(null);
  }, [container]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!container || !port || submitting) return;

    const normalizedHostname = hostname.trim().toLowerCase().replace(/\.$/, "");
    if (!normalizedHostname) {
      setFieldError("Domain is required.");
      return;
    }
    if (domains.some((domain) => domain.hostname === normalizedHostname)) {
      setFieldError("This domain already exists.");
      return;
    }

    setSubmitting(true);
    setFieldError(null);
    setError(null);
    try {
      const domain = await createDomain({
        hostname: normalizedHostname,
        kind: "Reverse proxy",
        target: getDockerDomainTarget(port),
        cache_enabled: false,
      });
      onCreated(domain);
      onOpenChange(false);
    } catch (cause) {
      const domainError = cause as DomainApiError;
      const hostnameError = domainError.fieldErrors?.hostname;
      if (hostnameError) setFieldError(hostnameError);
      else setError(getErrorMessage(cause, "Failed to connect the domain."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={container !== null} onOpenChange={(open) => !submitting && onOpenChange(open)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect domain</DialogTitle>
          <DialogDescription>
            Create a reverse proxy to {container ? getContainerLabel(container) : "this container"}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="docker-domain-hostname" className="text-[13px] font-medium text-foreground">
              Domain
            </label>
            <Input
              id="docker-domain-hostname"
              autoFocus
              value={hostname}
              onChange={(event) => {
                setHostname(event.target.value);
                setFieldError(null);
              }}
              placeholder="app.example.com"
              autoComplete="off"
              aria-invalid={fieldError ? true : undefined}
            />
            <FieldError message={fieldError ?? undefined} />
          </div>
          {ports.length > 1 ? (
            <div className="space-y-2">
              <label className="text-[13px] font-medium text-foreground">Public port</label>
              <Select value={port} onValueChange={setPort} disabled={submitting}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ports.map((publicPort) => (
                    <SelectItem key={publicPort} value={publicPort}>{publicPort}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="space-y-2">
            <label htmlFor="docker-domain-upstream" className="text-[13px] font-medium text-foreground">
              Upstream URL
            </label>
            <Input id="docker-domain-upstream" value={port ? getDockerDomainTarget(port) : ""} readOnly />
          </div>
          {error ? (
            <div className="rounded-lg border border-[var(--app-danger)]/30 bg-[var(--app-danger-soft)] px-3 py-2 text-sm text-[var(--app-danger)]">
              {error}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !port}>
              {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <World className="h-4 w-4" />}
              Connect domain
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DockerPage() {
  const imageCreateFeedbackDurationMs = 1500;
  const [activeTab, setActiveTab] = useState<DockerTab>("containers");
  const [status, setStatus] = useState<DockerStatus | null>(null);
  const [containers, setContainers] = useState<DockerContainer[]>([]);
  const [images, setImages] = useState<DockerImage[]>([]);
  const [domains, setDomains] = useState<DomainRecord[]>([]);
  const [publicIPv4, setPublicIPv4] = useState("");
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [pullDialogOpen, setPullDialogOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [containersError, setContainersError] = useState<string | null>(null);
  const [imagesError, setImagesError] = useState<string | null>(null);
  const [containerActionErrors, setContainerActionErrors] = useState<DockerContainerActionErrors>({});
  const [activeContainerID, setActiveContainerID] = useState<string | null>(null);
  const [pendingOperation, setPendingOperation] = useState<DockerContainerOperation | null>(null);
  const [activeImageReference, setActiveImageReference] = useState<string | null>(null);
  const [pendingImageOperation, setPendingImageOperation] = useState<DockerImageOperation | null>(null);
  const [createdImageReference, setCreatedImageReference] = useState<string | null>(null);
  const [expandedContainerID, setExpandedContainerID] = useState<string | null>(null);
  const [expandedContainerLogs, setExpandedContainerLogs] = useState<DockerContainerLogsState>(
    createDockerContainerLogsState,
  );
  const [expandedContainerResources, setExpandedContainerResources] = useState<DockerContainerResourcesState>(
    createDockerContainerResourcesState,
  );
  const [settingsContainer, setSettingsContainer] = useState<DockerContainer | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    action: Extract<DockerContainerMenuAction, "delete" | "recreate">;
    container: DockerContainer;
  } | null>(null);
  const [deleteContainerData, setDeleteContainerData] = useState(false);
  const [confirmDeleteImage, setConfirmDeleteImage] = useState<DockerImage | null>(null);
  const [saveImageContainer, setSaveImageContainer] = useState<DockerContainer | null>(null);
  const [connectDomainContainer, setConnectDomainContainer] = useState<DockerContainer | null>(null);
  const latestRequestRef = useRef(0);
  const createdImageTimeoutRef = useRef<number | null>(null);
  const expandedContainerIDRef = useRef<string | null>(null);
  const expandedContainerLogsRequestIdRef = useRef(0);
  const expandedContainerLogsBusyRef = useRef(false);
  const expandedContainerLogsSinceRef = useRef<string | null>(null);
  const expandedContainerResourcesRequestIdRef = useRef(0);
  const expandedContainerResourcesBusyRef = useRef(false);
  const latestDataRef = useRef<{
    status: DockerStatus | null;
    containers: DockerContainer[];
    images: DockerImage[];
  }>({
    status: null,
    containers: [],
    images: [],
  });

  useEffect(() => {
    latestDataRef.current = { status, containers, images };
  }, [status, containers, images]);

  useEffect(() => {
    return () => {
      if (createdImageTimeoutRef.current !== null) {
        window.clearTimeout(createdImageTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    expandedContainerIDRef.current = expandedContainerID;
  }, [expandedContainerID]);

  function resetExpandedContainerPanel(nextExpandedContainerID: string | null = null) {
    expandedContainerLogsRequestIdRef.current += 1;
    expandedContainerLogsBusyRef.current = false;
    expandedContainerLogsSinceRef.current = null;
    expandedContainerResourcesRequestIdRef.current += 1;
    expandedContainerResourcesBusyRef.current = false;
    expandedContainerIDRef.current = nextExpandedContainerID;
    setExpandedContainerID(nextExpandedContainerID);
    setExpandedContainerLogs(createDockerContainerLogsState());
    setExpandedContainerResources(createDockerContainerResourcesState());
  }

  function clearContainerActionError(containerID: string) {
    setContainerActionErrors((current) => {
      if (!(containerID in current)) {
        return current;
      }

      const nextErrors = { ...current };
      delete nextErrors[containerID];
      return nextErrors;
    });
  }

  async function loadContainerLogs(
    container: DockerContainer,
    options?: { preserveOutput?: boolean; background?: boolean },
  ) {
    if (expandedContainerLogsBusyRef.current) {
      return;
    }

    const requestId = expandedContainerLogsRequestIdRef.current + 1;
    expandedContainerLogsRequestIdRef.current = requestId;
    expandedContainerLogsBusyRef.current = true;
    expandedContainerIDRef.current = container.id;
    setExpandedContainerID(container.id);
    setExpandedContainerLogs((current) => ({
      output: options?.preserveOutput ? current.output : "",
      loading: options?.background ? false : true,
      refreshing: Boolean(options?.background),
      error: null,
    }));

    try {
      const output = await fetchDockerContainerLogs(container.id, {
        since: expandedContainerLogsSinceRef.current ?? undefined,
      });
      if (
        expandedContainerLogsRequestIdRef.current !== requestId ||
        expandedContainerIDRef.current !== container.id
      ) {
        return;
      }

      setExpandedContainerLogs({
        output: output.trim(),
        loading: false,
        refreshing: false,
        error: null,
      });
    } catch (error) {
      if (
        expandedContainerLogsRequestIdRef.current !== requestId ||
        expandedContainerIDRef.current !== container.id
      ) {
        return;
      }

      setExpandedContainerLogs((current) => ({
        output: options?.preserveOutput ? current.output : "",
        loading: false,
        refreshing: false,
        error: getErrorMessage(error, `Failed to load logs for ${getContainerLabel(container)}.`),
      }));
    } finally {
      if (expandedContainerLogsRequestIdRef.current === requestId) {
        expandedContainerLogsBusyRef.current = false;
      }
    }
  }

  async function loadContainerResources(
    container: DockerContainer,
    options?: { preserveDetails?: boolean; background?: boolean },
  ) {
    if (expandedContainerResourcesBusyRef.current) {
      return;
    }

    const requestId = expandedContainerResourcesRequestIdRef.current + 1;
    expandedContainerResourcesRequestIdRef.current = requestId;
    expandedContainerResourcesBusyRef.current = true;
    expandedContainerIDRef.current = container.id;
    setExpandedContainerID(container.id);
    setExpandedContainerResources((current) => ({
      details: options?.preserveDetails ? current.details : null,
      loading: options?.background ? false : true,
      refreshing: Boolean(options?.background),
      error: null,
    }));

    try {
      const details = await fetchDockerContainerDetails(container.id);
      if (
        expandedContainerResourcesRequestIdRef.current !== requestId ||
        expandedContainerIDRef.current !== container.id
      ) {
        return;
      }

      setExpandedContainerResources({
        details,
        loading: false,
        refreshing: false,
        error: null,
      });
    } catch (error) {
      if (
        expandedContainerResourcesRequestIdRef.current !== requestId ||
        expandedContainerIDRef.current !== container.id
      ) {
        return;
      }

      setExpandedContainerResources((current) => ({
        details: options?.preserveDetails ? current.details : null,
        loading: false,
        refreshing: false,
        error: getErrorMessage(error, `Failed to load resources for ${getContainerLabel(container)}.`),
      }));
    } finally {
      if (expandedContainerResourcesRequestIdRef.current === requestId) {
        expandedContainerResourcesBusyRef.current = false;
      }
    }
  }

  async function loadDocker(options: LoadOptions = {}) {
    const requestId = latestRequestRef.current + 1;
    latestRequestRef.current = requestId;

    if (options.silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    const [statusResult, containersResult, imagesResult] = await Promise.allSettled([
      fetchDockerStatus(),
      fetchDockerContainers(),
      fetchDockerImages(),
    ]);

    if (latestRequestRef.current !== requestId) {
      return;
    }

    const nextStatus =
      statusResult.status === "fulfilled"
        ? statusResult.value
        : options.silent
          ? latestDataRef.current.status
          : null;
    const nextContainers =
      containersResult.status === "fulfilled"
        ? containersResult.value
        : options.silent
          ? latestDataRef.current.containers
          : [];
    const nextImages =
      imagesResult.status === "fulfilled"
        ? imagesResult.value
        : options.silent
          ? latestDataRef.current.images
          : [];

    setStatus(nextStatus);
    setContainers(nextContainers);
    setImages(nextImages);
    setStatusError(statusResult.status === "rejected" ? getErrorMessage(statusResult.reason, "Failed to inspect Docker.") : null);
    setContainerActionErrors((current) => {
      if (Object.keys(current).length === 0) {
        return current;
      }

      if (!nextStatus?.installed || !nextStatus.service_running) {
        return {};
      }

      const visibleContainerIDs = new Set(nextContainers.map((container) => container.id));
      const nextErrors = Object.fromEntries(
        Object.entries(current).filter(([containerID]) => visibleContainerIDs.has(containerID)),
      );

      return Object.keys(nextErrors).length === Object.keys(current).length ? current : nextErrors;
    });

    if (nextStatus && (!nextStatus.installed || !nextStatus.service_running)) {
      setContainersError(null);
      setImagesError(null);
    } else {
      setContainersError(
        containersResult.status === "rejected"
          ? getErrorMessage(containersResult.reason, "Failed to load Docker containers.")
          : null,
      );
      setImagesError(
        imagesResult.status === "rejected"
          ? getErrorMessage(imagesResult.reason, "Failed to load Docker images.")
          : null,
      );
    }

    setLoading(false);
    setRefreshing(false);
  }

  async function loadDomains() {
    try {
      setDomains((await fetchDomains()).domains);
    } catch {
      // Docker inventory remains usable when domain data is temporarily unavailable.
    }
  }

  async function loadPublicIPv4() {
    try {
      setPublicIPv4((await fetchSystemStatus()).public_ipv4?.trim() ?? "");
    } catch {
      // Docker inventory remains usable when system data is temporarily unavailable.
    }
  }

  useEffect(() => {
    void loadDocker();
    void loadDomains();
    void loadPublicIPv4();

    return () => {
      latestRequestRef.current += 1;
      expandedContainerLogsRequestIdRef.current += 1;
      expandedContainerResourcesRequestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "containers") {
      return;
    }

    if (expandedContainerIDRef.current === null) {
      return;
    }

    const expandedContainer = containers.find((container) => container.id === expandedContainerIDRef.current);
    if (!expandedContainer) {
      resetExpandedContainerPanel();
      return;
    }

    void loadContainerLogs(expandedContainer, { preserveOutput: true });
    void loadContainerResources(expandedContainer, { preserveDetails: true });
  }, [activeTab, containers]);

  useEffect(() => {
    if (activeTab !== "containers" || expandedContainerID === null) {
      return;
    }

    const intervalID = window.setInterval(() => {
      const expandedContainer = latestDataRef.current.containers.find(
        (container) => container.id === expandedContainerIDRef.current,
      );
      if (!expandedContainer) {
        resetExpandedContainerPanel();
        return;
      }

      void loadContainerLogs(expandedContainer, {
        preserveOutput: true,
        background: true,
      });
      void loadContainerResources(expandedContainer, {
        preserveDetails: true,
        background: true,
      });
    }, 10000);

    return () => {
      window.clearInterval(intervalID);
    };
  }, [activeTab, expandedContainerID]);

  async function handleContainerAction(container: DockerContainer, action: DockerContainerAction) {
    if (activeContainerID !== null) {
      return;
    }

    const runAction =
      action === "start"
        ? startDockerContainer
        : action === "stop"
          ? stopDockerContainer
          : restartDockerContainer;

    setActiveContainerID(container.id);
    setPendingOperation(action);
    clearContainerActionError(container.id);

    try {
      const nextContainer = await runAction(container.id);
      clearContainerActionError(container.id);
      setContainers((current) =>
        current.map((item) => (item.id === container.id ? nextContainer : item)),
      );
      toast.success(getContainerActionSuccessMessage(action, nextContainer));
      void loadDocker({ silent: true });
    } catch (error) {
      const message = getErrorMessage(error, `Failed to ${action} container ${getContainerLabel(container)}.`);
      setContainerActionErrors((current) => ({ ...current, [container.id]: message }));
      toast.error(message);
    } finally {
      setActiveContainerID(null);
      setPendingOperation(null);
    }
  }

  async function handleRenameContainer(container: DockerContainer, name: string) {
    const nextName = name.trim();
    if (nextName === "" || activeContainerID !== null) {
      return;
    }

    setActiveContainerID(container.id);
    setPendingOperation("rename");
    clearContainerActionError(container.id);

    try {
      const nextContainer = await renameDockerContainer(container.id, nextName);
      clearContainerActionError(container.id);
      setContainers((current) =>
        sortDockerContainers([
          ...current.filter((item) => item.id !== container.id),
          nextContainer,
        ]),
      );
      toast.success(`Renamed container ${getContainerLabel(container)} to ${getContainerLabel(nextContainer)}.`);
      void loadDocker({ silent: true });
    } catch (error) {
      const message = getErrorMessage(error, `Failed to rename container ${getContainerLabel(container)}.`);
      setContainerActionErrors((current) => ({ ...current, [container.id]: message }));
      toast.error(message);
      throw error;
    } finally {
      setActiveContainerID(null);
      setPendingOperation(null);
    }
  }

  async function handleContainerSnapshot(container: DockerContainer) {
    if (activeContainerID !== null) {
      return;
    }

    setActiveContainerID(container.id);
    setPendingOperation("snapshot");

    try {
      const fileName = await downloadDockerContainerSnapshot(container.id);
      toast.success(`Downloaded ${fileName}.`);
    } catch (error) {
      toast.error(
        getErrorMessage(error, `Failed to download a snapshot for ${getContainerLabel(container)}.`),
      );
    } finally {
      setActiveContainerID(null);
      setPendingOperation(null);
    }
  }

  async function handleSaveContainerImage(image: string) {
    if (!saveImageContainer || activeContainerID !== null) {
      return;
    }

    const container = saveImageContainer;
    setActiveContainerID(container.id);
    setPendingOperation("save-image");

    try {
      await saveDockerContainerAsImage(container.id, image);
      setSaveImageContainer(null);
      toast.success(`Saved image ${image}.`);
      void loadDocker({ silent: true });
    } catch (error) {
      toast.error(
        getErrorMessage(error, `Failed to save ${getContainerLabel(container)} as image ${image}.`),
      );
      throw error;
    } finally {
      setActiveContainerID(null);
      setPendingOperation(null);
    }
  }

  async function handleSaveContainerSettings(
    container: DockerContainer,
    ports: DockerContainerPortMapping[],
    environment: EnvironmentVariable[],
    volumes: DockerContainerVolumeMapping[],
    options: { auto_start?: boolean; cpu_limit?: number; memory_limit_bytes?: number },
  ) {
    if (activeContainerID !== null) {
      return;
    }

    setActiveContainerID(container.id);
    setPendingOperation("settings");
    clearContainerActionError(container.id);

    try {
      const nextContainer = await updateDockerContainerSettings(container.id, { ports, environment, volumes, ...options });
      clearContainerActionError(container.id);
      setContainers((current) =>
        sortDockerContainers([
          ...current.filter((item) => item.id !== container.id),
          nextContainer,
        ]),
      );
      if (expandedContainerIDRef.current === container.id) {
        resetExpandedContainerPanel();
      }
      setSettingsContainer(null);
      toast.success(`Updated settings for ${getContainerLabel(nextContainer)}.`);
      void loadDocker({ silent: true });
    } catch (error) {
      toast.error(getErrorMessage(error, `Failed to save settings for ${getContainerLabel(container)}.`));
      throw error;
    } finally {
      setActiveContainerID(null);
      setPendingOperation(null);
    }
  }

  async function handleConfirmedContainerAction(container: DockerContainer, action: "delete" | "recreate") {
    if (activeContainerID !== null) {
      return;
    }

    setActiveContainerID(container.id);
    setPendingOperation(action);
    clearContainerActionError(container.id);

    try {
      if (action === "delete") {
        await deleteDockerContainer(container.id, { deleteData: deleteContainerData });
        clearContainerActionError(container.id);
        setContainers((current) => current.filter((item) => item.id !== container.id));
        setConfirmAction(null);
        toast.success(
          `Deleted container ${getContainerLabel(container)}${deleteContainerData ? " and its data" : ""}.`,
        );
      } else {
        const nextContainer = await recreateDockerContainer(container.id);
        clearContainerActionError(container.id);
        setContainers((current) =>
          sortDockerContainers([
            ...current.filter((item) => item.id !== container.id),
            nextContainer,
          ]),
        );
        setConfirmAction(null);
        toast.success(`Recreated container ${getContainerLabel(nextContainer)}.`);
      }

      void loadDocker({ silent: true });
    } catch (error) {
      const message = getErrorMessage(error, `Failed to ${action} container ${getContainerLabel(container)}.`);
      setContainerActionErrors((current) => ({ ...current, [container.id]: message }));
      toast.error(message);
    } finally {
      setActiveContainerID(null);
      setPendingOperation(null);
    }
  }

  async function handleCreateContainerFromImage(image: DockerImage) {
    if (activeContainerID !== null || activeImageReference !== null) {
      return;
    }

    const imageReference = getDockerImageReference(image);
    if (createdImageTimeoutRef.current !== null) {
      window.clearTimeout(createdImageTimeoutRef.current);
      createdImageTimeoutRef.current = null;
    }
    setCreatedImageReference((current) => (current === imageReference ? null : current));
    setActiveImageReference(imageReference);
    setPendingImageOperation("create");

    try {
      const container = await createDockerContainer({ image: imageReference });
      setCreatedImageReference(imageReference);
      createdImageTimeoutRef.current = window.setTimeout(() => {
        setCreatedImageReference((current) => (current === imageReference ? null : current));
        createdImageTimeoutRef.current = null;
      }, imageCreateFeedbackDurationMs);
      toast.success(`Created container ${getContainerLabel(container)} from ${getDockerImageLabel(image)}.`);
      void loadDocker({ silent: true });
    } catch (error) {
      toast.error(getErrorMessage(error, `Failed to create a container from ${getDockerImageLabel(image)}.`));
    } finally {
      setActiveImageReference(null);
      setPendingImageOperation(null);
    }
  }

  async function handlePullImage(image: string) {
    if (activeContainerID !== null || activeImageReference !== null) {
      return;
    }

    const target = image.trim();
    if (target === "") {
      return;
    }

    setActiveImageReference(target);
    setPendingImageOperation("pull");

    try {
      await pullDockerImage(target);
      toast.success(`Pulled image ${target}.`);
      void loadDocker({ silent: true });
    } catch (error) {
      toast.error(getErrorMessage(error, `Failed to pull Docker image ${target}.`));
      throw error;
    } finally {
      setActiveImageReference(null);
      setPendingImageOperation(null);
    }
  }

  async function handleConfirmedImageDelete(image: DockerImage) {
    if (activeContainerID !== null || activeImageReference !== null) {
      return;
    }

    const imageReference = getDockerImageReference(image);
    setCreatedImageReference((current) => (current === imageReference ? null : current));
    setActiveImageReference(imageReference);
    setPendingImageOperation("delete");

    try {
      await deleteDockerImage(imageReference);
      setConfirmDeleteImage(null);
      toast.success(`Deleted image ${getDockerImageLabel(image)}.`);
      void loadDocker({ silent: true });
    } catch (error) {
      toast.error(getErrorMessage(error, `Failed to delete Docker image ${getDockerImageLabel(image)}.`));
    } finally {
      setActiveImageReference(null);
      setPendingImageOperation(null);
    }
  }

  function handleContainerMenuAction(container: DockerContainer, action: DockerContainerMenuAction) {
    if (action === "snapshot") {
      void handleContainerSnapshot(container);
      return;
    }

    if (action === "save-image") {
      setSaveImageContainer(container);
      return;
    }

    setDeleteContainerData(false);
    setConfirmAction({ action, container });
  }

  function handleToggleContainerLogs(container: DockerContainer) {
    if (expandedContainerID === container.id) {
      resetExpandedContainerPanel();
      return;
    }

    resetExpandedContainerPanel(container.id);
    void loadContainerLogs(container);
    void loadContainerResources(container);
  }

  function handleClearContainerLogs(container: DockerContainer) {
    if (expandedContainerID !== container.id) {
      return;
    }

    expandedContainerLogsRequestIdRef.current += 1;
    expandedContainerLogsBusyRef.current = false;
    expandedContainerLogsSinceRef.current = new Date().toISOString();
    setExpandedContainerLogs({
      output: "",
      loading: false,
      refreshing: false,
      error: null,
    });
    toast.success(`Cleared logs for ${getContainerLabel(container)}.`);
  }

  const canManageDocker = Boolean(status?.installed && status.service_running);
  const anyActionInFlight = activeContainerID !== null || activeImageReference !== null;
  const actions = (
    <>
      <Button
        size="sm"
        onClick={() => setCreateDialogOpen(true)}
        disabled={!canManageDocker || loading || anyActionInFlight}
      >
        <Plus className="h-4 w-4" />
        Add Container
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setPullDialogOpen(true)}
        disabled={!canManageDocker || loading || anyActionInFlight}
      >
        <Download className="h-4 w-4" />
        Pull Image
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          void loadDocker({ silent: true });
          void loadDomains();
          void loadPublicIPv4();
        }}
        disabled={loading || refreshing || anyActionInFlight}
      >
        {refreshing ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        Refresh
      </Button>
    </>
  );

  const activeDataCount = activeTab === "containers" ? containers.length : images.length;
  const activeTabError = activeTab === "containers" ? containersError : imagesError;
  const headerMeta = getPageMeta(status, containers, images, activeTab);
  const statusUnavailable = status ? !status.installed || !status.service_running : false;

  return (
    <div>
      <PageHeader title="Docker" meta={headerMeta} actions={actions} />
      <AddDockerContainerDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onCreated={(container) => {
          toast.success(`Created container ${getContainerLabel(container)}.`);
          void loadDocker({ silent: true });
        }}
      />
      <PullDockerImageDialog
        open={pullDialogOpen}
        busyImage={pendingImageOperation === "pull" ? activeImageReference : null}
        onOpenChange={setPullDialogOpen}
        onPull={handlePullImage}
      />
      <DockerContainerSettingsDialog
        open={settingsContainer !== null}
        container={settingsContainer}
        saving={
          settingsContainer !== null &&
          activeContainerID === settingsContainer.id &&
          pendingOperation === "settings"
        }
        onOpenChange={(open) => {
          if (!open && activeContainerID === null) {
            setSettingsContainer(null);
          }
        }}
        onSave={handleSaveContainerSettings}
        onContainerChanged={(nextContainer) => {
          setContainers((current) =>
            sortDockerContainers(current.map((item) => (item.id === nextContainer.id ? nextContainer : item))),
          );
          if (expandedContainerIDRef.current === nextContainer.id) resetExpandedContainerPanel();
          void loadDocker({ silent: true });
        }}
      />
      <ConnectDockerDomainDialog
        container={connectDomainContainer}
        domains={domains}
        onOpenChange={(open) => {
          if (!open) setConnectDomainContainer(null);
        }}
        onCreated={(domain) => {
          setDomains((current) => [domain, ...current]);
          toast.success(`Connected ${domain.hostname} to ${connectDomainContainer ? getContainerLabel(connectDomainContainer) : "container"}.`);
        }}
      />
      <SaveDockerContainerImageDialog
        open={saveImageContainer !== null}
        container={saveImageContainer}
        saving={
          saveImageContainer !== null &&
          activeContainerID === saveImageContainer.id &&
          pendingOperation === "save-image"
        }
        onOpenChange={(open) => {
          if (!open && activeContainerID === null) {
            setSaveImageContainer(null);
          }
        }}
        onSave={handleSaveContainerImage}
      />
      <ConfirmDialog
        open={confirmDeleteImage !== null}
        onOpenChange={(open) => {
          if (!open && activeImageReference === null) {
            setConfirmDeleteImage(null);
          }
        }}
        title={`Delete ${confirmDeleteImage ? getDockerImageLabel(confirmDeleteImage) : "image"}?`}
        desc="This removes the local Docker image from this node. Docker will block the deletion if any containers still use it."
        confirmText="Delete image"
        destructive
        isLoading={
          confirmDeleteImage !== null &&
          activeImageReference === getDockerImageReference(confirmDeleteImage) &&
          pendingImageOperation === "delete"
        }
        handleConfirm={() => {
          if (!confirmDeleteImage) {
            return;
          }

          void handleConfirmedImageDelete(confirmDeleteImage);
        }}
      />
      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open && activeContainerID === null) {
            setConfirmAction(null);
            setDeleteContainerData(false);
          }
        }}
        title={
          confirmAction?.action === "delete"
            ? `Delete ${confirmAction ? getContainerLabel(confirmAction.container) : "container"}?`
            : `Recreate ${confirmAction ? getContainerLabel(confirmAction.container) : "container"}?`
        }
        desc={
          confirmAction?.action === "delete"
            ? "This removes the container immediately. Its FlowPanel-managed data is preserved unless selected below."
            : "This removes the current container and creates a new one from the same Docker configuration. Running containers are started again after recreation."
        }
        confirmText={confirmAction?.action === "delete" ? "Delete container" : "Recreate container"}
        destructive={confirmAction?.action === "delete"}
        isLoading={
          confirmAction !== null &&
          activeContainerID === confirmAction.container.id &&
          pendingOperation === confirmAction.action
        }
        handleConfirm={() => {
          if (!confirmAction) {
            return;
          }

          void handleConfirmedContainerAction(confirmAction.container, confirmAction.action);
        }}
      >
        {confirmAction?.action === "delete" ? (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--app-border)] px-3 py-3">
            <Checkbox
              checked={deleteContainerData}
              onCheckedChange={(checked) => setDeleteContainerData(checked === true)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">Delete container and data</span>
              <span className="block text-xs text-muted-foreground">
                Permanently remove this container&apos;s directory under data/docker_volumes.
              </span>
            </span>
          </label>
        ) : null}
      </ConfirmDialog>

      <section className="px-4 sm:px-6 lg:px-8">
        <div className="space-y-4">
          <div
            className="flex flex-col gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-bg-2)] p-2 shadow-[var(--app-shadow)] sm:flex-row"
            role="tablist"
            aria-label="Docker inventory tabs"
          >
            <TabButton
              active={activeTab === "containers"}
              label="Containers"
              count={containers.length}
              onClick={() => setActiveTab("containers")}
            />
            <TabButton
              active={activeTab === "images"}
              label="Images"
              count={images.length}
              onClick={() => setActiveTab("images")}
            />
          </div>

          {statusError ? (
            <div className="rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
              {statusError}
            </div>
          ) : null}

          {!statusUnavailable && activeTabError ? (
            <div className="rounded-xl border border-[var(--app-danger-soft)] bg-[var(--app-danger-soft)] px-4 py-3 text-sm text-foreground">
              {activeTabError}
            </div>
          ) : null}

          {loading ? activeTab === "containers" ? <ContainersSkeleton /> : <ImagesSkeleton /> : null}

          {!loading && status && !status.installed ? (
            <DockerEmptyState
              title="Docker is not installed"
              description="Install Docker from the Applications page first, then container and image inventory will appear here."
            />
          ) : null}

          {!loading && status && status.installed && !status.service_running ? (
            <DockerEmptyState
              title="Docker daemon is offline"
              description="The Docker service is installed but not running, so container and image inventory are unavailable right now."
            />
          ) : null}

          {!loading && !status && statusError && activeDataCount === 0 ? (
            <DockerEmptyState
              title={`Docker ${activeTab} are unavailable`}
              description="FlowPanel could not inspect Docker right now. Try refreshing after Docker becomes reachable again."
            />
          ) : null}

          {!loading && activeTab === "containers" && !statusUnavailable && containersError && containers.length === 0 ? (
            <DockerEmptyState
              title="Docker containers are unavailable"
              description="FlowPanel could not read the container inventory right now. Try refreshing after Docker becomes reachable again."
            />
          ) : null}

          {!loading && activeTab === "images" && !statusUnavailable && imagesError && images.length === 0 ? (
            <DockerEmptyState
              title="Docker images are unavailable"
              description="FlowPanel could not read the image inventory right now. Try refreshing after Docker becomes reachable again."
            />
          ) : null}

          {!loading && activeTab === "containers" && !containersError && !statusUnavailable && containers.length === 0 ? (
            <DockerEmptyState
              title="No containers found"
              description="Containers will appear here as soon as Docker workloads are created on this node."
            />
          ) : null}

          {!loading && activeTab === "images" && !imagesError && !statusUnavailable && images.length === 0 ? (
            <DockerEmptyState
              title="No images found"
              description="Pulled and built Docker images will appear here as soon as Docker starts caching them on this node. Use Pull Image to download one without creating a container yet."
            />
          ) : null}

          {!loading && activeTab === "containers" && containers.length > 0 ? (
            <ContainerList
              containers={containers}
              domains={domains}
              publicIPv4={publicIPv4}
              activeContainerID={activeContainerID}
              pendingOperation={pendingOperation}
              actionErrors={containerActionErrors}
              expandedContainerID={expandedContainerID}
              containerLogs={expandedContainerLogs}
              containerResources={expandedContainerResources}
              onAction={handleContainerAction}
              onClearActionError={clearContainerActionError}
              onMenuAction={handleContainerMenuAction}
              onRename={handleRenameContainer}
              onOpenSettings={setSettingsContainer}
              onConnectDomain={setConnectDomainContainer}
              onToggleExpandedContainer={handleToggleContainerLogs}
              onClearContainerLogs={handleClearContainerLogs}
            />
          ) : null}
          {!loading && activeTab === "images" && images.length > 0 ? (
            <ImageList
              images={images}
              activeImageReference={activeImageReference}
              createdImageReference={createdImageReference}
              pendingOperation={pendingImageOperation}
              disabled={anyActionInFlight}
              onCreateContainer={(image) => {
                void handleCreateContainerFromImage(image);
              }}
              onDelete={setConfirmDeleteImage}
            />
          ) : null}
        </div>
      </section>
    </div>
  );
}
