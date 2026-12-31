import { __ } from "@wordpress/i18n";
import { useBlockProps, InspectorControls } from "@wordpress/block-editor";
import apiFetch from "@wordpress/api-fetch";
import { useState, useEffect } from "@wordpress/element";
import { useServerSideRender } from "@wordpress/server-side-render";
import { RawHTML } from "@wordpress/element";
import {
  Panel,
  PanelBody,
  ToggleControl,
  CheckboxControl,
  __experimentalNumberControl as NumberControl,
  __experimentalInputControl as InputControl,
  ColorPicker,
} from "@wordpress/components";

import "./editor.scss";

const EXCLUDED_TYPES = new Set([
  "nav_menu_item", "wp_block", "wp_template", "wp_template_part",
  "wp_navigation", "wp_global_styles", "wp_font_family", "wp_font_face",
]);

// The REST base may differ from the taxonomy name, especially for custom taxonomies.
const fallbackRestBase = (taxonomy) =>
  taxonomy === "category" ? "categories" :
  taxonomy === "post_tag" ? "tags" : taxonomy;

async function fetchAllTerms(restBase) {
  const terms = [];
  for (let page = 1; ; page += 1) {
    const batch = await apiFetch({
      path: `/wp/v2/${encodeURIComponent(restBase)}?per_page=100&page=${page}`,
    });
    terms.push(...batch);
    if (batch.length < 100) return terms;
  }
}

function GalleryPreview({ attributes }) {
  const blockProps = useBlockProps();
  const { content, status, error } = useServerSideRender({
    block: "tsjippy-page-gallery/show",
    attributes,
    urlQueryArgs: { context: "edit" },
  });

  let preview;
  if (status === "loading") {
    preview = __("Loading...", "tsjippy");
  } else if (status === "error") {
    preview = `${__("Error", "tsjippy")}: ${error?.message || String(error || "Unknown error")}`;
  } else {
    preview = <RawHTML>{content || ""}</RawHTML>;
  }

  return <div {...blockProps}>{preview}</div>;
}

const Edit = ({ setAttributes, attributes }) => {
  const { postTypes = [], categories = {}, color } = attributes;
  const [availablePostTypes, setAvailablePostTypes] = useState([]);
  const [availableCategories, setAvailableCategories] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadTaxonomies() {
      try {
        const [typesResponse, taxonomiesResponse] = await Promise.all([
          apiFetch({ path: "/wp/v2/types?public=true" }),
          apiFetch({ path: "/wp/v2/taxonomies" }),
        ]);
        if (!active) return;

        const types = Object.values(typesResponse).filter(
          (type) => !EXCLUDED_TYPES.has(type.slug)
        );
        setAvailablePostTypes(types);

        // Initialize every post type, including those without taxonomies.
        const nextCategories = Object.fromEntries(types.map((type) => [type.slug, {}]));
        setAvailableCategories(nextCategories);

        // Fetch each taxonomy only once and share its terms across post types.
        const taxonomyTypes = new Map();
        types.forEach((type) => {
          (type.taxonomies || []).forEach((taxonomy) => {
            if (!taxonomyTypes.has(taxonomy)) taxonomyTypes.set(taxonomy, []);
            taxonomyTypes.get(taxonomy).push(type.slug);
          });
        });

        await Promise.all(Array.from(taxonomyTypes, async ([taxonomy, typeSlugs]) => {
          const restBase = taxonomiesResponse[taxonomy]?.rest_base || fallbackRestBase(taxonomy);
          try {
            const terms = await fetchAllTerms(restBase);
            if (!active) return;
            setAvailableCategories((previous) => {
              const updated = { ...previous };
              typeSlugs.forEach((slug) => {
                updated[slug] = { ...(updated[slug] || {}), [restBase]: terms };
              });
              return updated;
            });
          } catch (error) {
            if (active) setLoadError((previous) =>
              [previous, `${taxonomy}: ${error?.message || String(error)}`].filter(Boolean).join("; ")
            );
          }
        }));
      } catch (error) {
        if (active) setLoadError(error?.message || String(error));
      } finally {
        if (active) setLoading(false);
      }
    }

    loadTaxonomies();
    return () => { active = false; };
  }, []);

  const onPostTypeSelect = (slug, checked) => {
    const next = checked
      ? [...new Set([...postTypes, slug])]
      : postTypes.filter((item) => item !== slug);
    setAttributes({ postTypes: next });
  };

  const onCategorySelect = (type, tax, slug, checked) => {
    const selected = categories[type]?.[tax] || [];
    const updated = checked
      ? [...new Set([...selected, slug])]
      : selected.filter((item) => item !== slug);

    setAttributes({
      categories: {
        ...categories,
        [type]: { ...(categories[type] || {}), [tax]: updated },
      },
    });
  };

  const updateNumber = (key, value, min, max = Number.MAX_SAFE_INTEGER) => {
    if (value === "" || value === null || value === undefined) return;
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return;
    setAttributes({ [key]: Math.min(max, Math.max(min, parsed)) });
  };

  const getPostTypeCheckboxes = () => {
    if (loading && !availablePostTypes.length) return <p>{__("Loading...", "tsjippy")}</p>;
    if (!availablePostTypes.length) return <p>{__("No post types available.", "tsjippy")}</p>;

    return availablePostTypes.map((type) => (
      <CheckboxControl
        key={type.slug}
        label={type.name}
        checked={postTypes.includes(type.slug)}
        onChange={(checked) => onPostTypeSelect(type.slug, checked)}
      />
    ));
  };

  const getCategoryTypeCheckboxes = () => {
    if (!postTypes.length) return <p>{__("Select a post type first...", "tsjippy")}</p>;

    return (
      <>
        <p>{__("Select the categories you want from any post type. Leave empty for all.", "tsjippy")}</p>
        {postTypes.map((postType) => {
          const taxonomies = availableCategories[postType] || {};
          return (
            <div key={postType}>
              <h2><b>{availablePostTypes.find((type) => type.slug === postType)?.name || postType}</b></h2>
              {!Object.keys(taxonomies).length && (
                <p>{loading ? __("Loading...", "tsjippy") : __("No taxonomies available.", "tsjippy")}</p>
              )}
              {Object.entries(taxonomies).map(([tax, terms]) => (
                <div key={`${postType}-${tax}`}>
                  <h3>{tax.charAt(0).toUpperCase() + tax.slice(1)}</h3>
                  {terms.map((term) => (
                    <CheckboxControl
                      key={`${postType}-${tax}-${term.id}`}
                      label={term.name}
                      checked={(categories[postType]?.[tax] || []).includes(term.slug)}
                      onChange={(checked) => onCategorySelect(postType, tax, term.slug, checked)}
                    />
                  ))}
                </div>
              ))}
            </div>
          );
        })}
      </>
    );
  };

  return (
    <>
      <InspectorControls>
        <Panel>
          <PanelBody title={__("Properties", "tsjippy")} initialOpen={true}>
            <InputControl
              label={__("Title", "tsjippy")}
              isPressEnterToChange={true}
              value={attributes.title || ""}
              onChange={(value) => setAttributes({ title: value })}
            />
            <p>{__("How many posts should be shown at once", "tsjippy")}</p>
            <NumberControl
              label={__("Posts Amount", "tsjippy")}
              value={attributes.amount}
              onChange={(value) => updateNumber("amount", value, 1, 12)}
              min={1}
              max={12}
            />
            <ToggleControl
              label={__("Use Full Page Width", "tsjippy")}
              checked={!!attributes.fullwidth}
              onChange={(checked) => setAttributes({ fullwidth: checked })}
            />
            <p>{__("How often should we refresh in seconds", "tsjippy")}</p>
            <NumberControl
              label={__("Refresh rate", "tsjippy")}
              value={attributes.speed}
              onChange={(value) => updateNumber("speed", value, 30)}
              min={30}
            />
          </PanelBody>
          <PanelBody title={__("Background Color", "tsjippy")} initialOpen={false}>
            <ColorPicker
              color={color}
              onChange={(value) => setAttributes({ color: value })}
              enableAlpha
              defaultValue="#000"
            />
          </PanelBody>
          <PanelBody title={__("Post Types", "tsjippy")} initialOpen={false}>
            <p>{__("Select the post types you want to include in the gallery:", "tsjippy")}</p>
            {getPostTypeCheckboxes()}
          </PanelBody>
          <PanelBody title={__("Categories", "tsjippy")} initialOpen={false}>
            {getCategoryTypeCheckboxes()}
          </PanelBody>
          {loadError && <p role="alert">{__("Could not load some editor options:", "tsjippy")} {loadError}</p>}
        </Panel>
      </InspectorControls>
      <GalleryPreview attributes={attributes} />
    </>
  );
};

export default Edit;
