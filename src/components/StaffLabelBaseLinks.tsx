import AdminHelp from './AdminHelp';
import React from "react";
import {
  labelBaseIdentity,
  type ImportedLabel,
  type ImportedProduct,
  type LabelBaseBinding,
  type LabelBaseBindingsApi,
} from "../lib/staffLabelImport";
import type { StaffPdfApi } from "../services/staffPdfService";
import { worksheetResolver, type WorksheetLibrary } from "../lib/workshopWorksheet";
import type { StaffPdfBase } from "../lib/staffPdf";
import { suggestLabelBases } from "../lib/staffLabelBaseSuggestions";
import StaffPdfPicker from "./StaffPdfPicker";
import ConfirmDialog from "./ConfirmDialog";

const button =
  "ui-button border border-gray-700 hover:border-pink-400 focus-visible:outline-pink-400 disabled:opacity-50";
type ProductGroup = { identity: string; product: ImportedProduct; pages: Set<number> };
export default function StaffLabelBaseLinks({
  pages,
  api,
  library,
}: {
  pages: ImportedLabel[];
  api: LabelBaseBindingsApi;
  library: Pick<StaffPdfApi, "list">;
}) {
  const groups = new Map<string, ProductGroup>();
  pages.forEach((page, i) => {
    if (page.excluded || page.issue) return;
    page.products.forEach((product) => {
      const identity = labelBaseIdentity(product);
      const group = groups.get(identity) ?? { identity, product, pages: new Set<number>() };
      group.pages.add(page.number ?? i + 1);
      groups.set(identity, group);
    });
  });
  const signature = JSON.stringify([...groups.keys()].sort());
  const [links, setLinks] = React.useState<Record<string, LabelBaseBinding>>({});
  const [bases, setBases] = React.useState<StaffPdfBase[]>([]);
  const [recipeLibrary, setRecipeLibrary] = React.useState<WorksheetLibrary>({ bases: [], layouts: [], truncated: false });
  const [loading, setLoading] = React.useState(true),
    [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState(""),
    [message, setMessage] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [picker, setPicker] = React.useState<ProductGroup>();
  const [action, setAction] = React.useState<{
    group: ProductGroup;
    baseId: string | null;
    expectedVersion: number;
  }>();
  const request = React.useRef(0),
    mounted = React.useRef(false);
  const cached = React.useRef<{api:LabelBaseBindingsApi;library:Pick<StaffPdfApi,"list">;identities:Set<string>} | undefined>(undefined);
  const suggestions = React.useMemo(
    () => picker ? suggestLabelBases(picker.product, bases) : [], [picker, bases],
  );
  async function load() {
    const version = ++request.current;
    setLoading(true);
    setError("");
    try {
      const [libraryResult, bindings] = await Promise.all([
        library.list(),
        api.lookup([...groups.values()].map((g) => g.product)),
      ]);
      if (version === request.current) {
        setBases(libraryResult.bases);
        setRecipeLibrary(libraryResult);
        setLinks(bindings);
        cached.current = { api, library, identities: new Set(groups.keys()) };
      }
    } catch (error) {
      if (version === request.current)
        setError((error as Error)?.message || "Não foi possível carregar os vínculos das bases.");
    } finally {
      if (version === request.current) setLoading(false);
    }
  }
  React.useEffect(() => {
    mounted.current = true;
    setPicker(undefined);
    setAction(undefined);
    setSaving(false);
    setMessage("");
    if (cached.current?.api === api && cached.current.library === library &&
      [...groups.keys()].every(identity => cached.current!.identities.has(identity))) setLoading(false);
    else void load();
    return () => {
      mounted.current = false;
      request.current++;
    };
  }, [api, library, signature]);
  async function save() {
    if (!action || saving) return;
    const version = request.current;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const binding = await api.save(action.group.product, action.baseId, action.expectedVersion);
      window.dispatchEvent(new Event('gb:manual-orders-updated'));
      if (version !== request.current) return;
      setLinks((old) => ({ ...old, [action.group.identity]: binding }));
      setAction(undefined);
      setMessage(
        binding.baseId ? "Vínculo da base salvo para toda a equipe." : "Vínculo da base removido.",
      );
    } catch (error) {
      if (version !== request.current) return;
      if ((error as { status?: number }).status === 409) {
        await load();
        setAction(undefined);
      }
      if (mounted.current)
        setError((error as Error)?.message || "Não foi possível salvar o vínculo da base.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  }
  const resolve = React.useMemo(() => worksheetResolver({ ...recipeLibrary, bindings: Object.fromEntries(Object.keys(links).map(key => [key, links[key].baseId])) }), [recipeLibrary, links]);
  if (!groups.size) return null;
  const recipe = (group: ProductGroup) => resolve(group.product.sku, group.product.variation, group.product.description);
  const automated = (group: ProductGroup) => Boolean(recipe(group) && (!links[group.identity] || links[group.identity].available));
  const pending = [...groups.values()].filter(group => !automated(group)).length;
  const options = bases.map((base) => ({
    id: base.id,
    name: [base.category, base.name].filter(Boolean).join(" · "),
  }));
  const term = query.trim().toLocaleLowerCase("pt-BR");
  return (
    <details className="rounded-xl border border-gray-700 p-4">
      <summary className="cursor-pointer font-semibold">
        Vínculos com bases · {loading ? "carregando…" : pending + " sem receita na etiqueta"}
      </summary>
      <div className="mt-4 space-y-3">
        <p className="text-sm text-gray-400">
          Produtos com base e molde identificados entram na fabricação automática. O vínculo explícito prevalece sobre a identificação por SKU ou variação. Se a etiqueta não identificar o modelo, a planilha ainda pode identificá-lo pelo rastreio.
        </p>
        {loading && (
          <p role="status" className="text-sm">
            Carregando bases e vínculos…
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="text-sm text-green-300">
            {message}
          </p>
        )}
        <button
          type="button"
          className={button}
          disabled={loading || saving}
          onClick={() => void load()}
        >
          Atualizar bases e vínculos
        </button>
        {!loading && !bases.length && (
          <p className="text-sm text-amber-200">
            Cadastre uma base em Bases e moldes para fazer o vínculo.
          </p>
        )}
        <label className="grid gap-1 text-sm">
          Filtrar produtos para vincular
          <input
            className="ui-field min-w-0 border border-gray-700 bg-black"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <ul className="max-h-96 space-y-3 overflow-auto">
          {[...groups.values()]
            .filter((g) =>
              [g.product.sku, g.product.description, g.product.variation]
                .join(" ")
                .toLocaleLowerCase("pt-BR")
                .includes(term),
            )
            .map((group) => {
              const binding = links[group.identity];
              const inferred = !binding && recipe(group);
              return (
                <li key={group.identity} className="space-y-2 rounded-lg border border-gray-800 p-3">
                  <p className="break-words font-medium">
                    {[
                      group.product.description,
                      group.product.variation,
                      group.product.sku && "SKU " + group.product.sku,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p className="text-xs text-gray-400">{group.pages.size} etiqueta(s)</p>
                  {binding?.baseId ? (
                    <div className="text-sm">
                      <p className={automated(group) ? "text-green-300" : "text-amber-200"}>
                        {binding.available
                          ? (binding.name ?? bases.find((b) => b.id === binding.baseId)?.name) + (automated(group) ? "" : " · Manual: sem molde compatível")
                          : "Manual · Base indisponível"}
                      </p>
                      <AdminHelp title="Detalhes do vínculo"><code className="block break-all text-xs text-gray-400">{binding.baseId}</code></AdminHelp>
                    </div>
                  ) : (
                    inferred ? <p className="text-sm text-green-300">{bases.find(base => base.id === inferred.baseId)?.name} · Identificada automaticamente</p> :
                    <p className="text-sm text-amber-200">{binding ? "Manual · Sem base vinculada" : "Sem base identificada na etiqueta"}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={loading || saving || !bases.length}
                      onClick={() => {
                        setError("");
                        setPicker(group);
                      }}
                    >
                      {binding?.baseId || inferred ? "Alterar base" : "Selecionar base"}
                    </button>
                    {(binding?.baseId || inferred) && (
                      <button
                        type="button"
                        className={button}
                        disabled={loading || saving}
                        onClick={() => {
                          setError("");
                          setAction({ group, baseId: null, expectedVersion: binding?.version ?? 0 });
                        }}
                      >
                        Remover vínculo
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
        </ul>
      </div>
      {picker && (
        <StaffPdfPicker
          title="Escolher base do produto"
          options={options}
          suggestions={suggestions}
          context={[
            picker.product.description,
            picker.product.variation,
            picker.product.sku && "SKU " + picker.product.sku,
          ].filter(Boolean).join(" · ")}
          selected={links[picker.identity]?.baseId ?? recipe(picker)?.baseId ?? ""}
          onChoose={(baseId) =>
            setAction({ group: picker, baseId, expectedVersion: links[picker.identity]?.version ?? 0 })
          }
          onClose={() => setPicker(undefined)}
        />
      )}
      {action && (
        <ConfirmDialog
          title={action.baseId ? "Salvar vínculo da base?" : "Remover vínculo da base?"}
          message={
            error ||
            (action.baseId
              ? "A base “" +
                (options.find((b) => b.id === action.baseId)?.name ?? action.baseId) +
                "” será vinculada a este produto e variação nas " +
                action.group.pages.size +
                " etiqueta(s) deste arquivo e nas próximas importações da equipe."
              : "O vínculo deste produto e variação será removido para toda a equipe. A identificação automática ficará bloqueada até que uma nova base seja selecionada. Os pedidos pendentes seguirão para a produção manual.")
          }
          confirmLabel={action.baseId ? "Salvar vínculo" : "Remover vínculo"}
          busy={saving}
          onCancel={() => setAction(undefined)}
          onConfirm={() => void save()}
        />
      )}
    </details>
  );
}
