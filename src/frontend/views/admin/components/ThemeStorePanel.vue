<template>
  <div id="tab-theme-store" class="tab-content" :class="{ active: activeTab === 'themeStore' }">
    <div class="settings-section admin-theme-section">
      <div class="section-title"><span>▸</span> {{ trans.adminThemeSectionTitle }}</div>
      <p class="admin-theme-intro">{{ trans.adminThemeSectionDesc }}</p>

      <div class="theme-store-toolbar mb-4">
        <div class="theme-current">
          <span class="theme-current-label">{{ trans.currentAdminTheme }}</span>
          <span class="theme-current-value">{{ currentAdminThemeLabel }}</span>
        </div>
        <div class="admin-theme-fallback-note">
          {{ trans.adminThemeSafeFallbackTip }} <code>/admin?adminTheme=builtin</code>
        </div>
      </div>

      <div class="admin-theme-grid mb-4">
        <div class="admin-theme-card" :class="{ active: activeAdminTheme === 'builtin' }">
          <div class="admin-theme-swatch swatch-builtin">
            <span class="swatch-dot"></span>
            <span class="swatch-bar"></span>
            <span class="swatch-chip">$ _</span>
          </div>
          <div class="admin-theme-card-body">
            <div class="theme-header">
              <h3 class="theme-title">{{ trans.adminThemeBuiltinTitle }}</h3>
              <span v-if="activeAdminTheme === 'builtin'" class="admin-theme-active-badge">{{ trans.adminThemeActive }}</span>
            </div>
            <p class="theme-desc admin-theme-card-desc">{{ trans.adminThemeBuiltinDesc }}</p>
            <div class="theme-actions">
              <button
                type="button"
                class="btn btn-sm"
                :class="{ 'btn-primary': activeAdminTheme !== 'builtin' }"
                :disabled="applyingAdminTheme === 'builtin' || activeAdminTheme === 'builtin'"
                @click="applyAdminThemeChoice('builtin')"
              >
                {{ applyingAdminTheme === 'builtin' ? trans.saving : (activeAdminTheme === 'builtin' ? `✓ ${trans.adminThemeActive}` : trans.adminThemeUseThis) }}
              </button>
            </div>
          </div>
        </div>

        <div class="admin-theme-card" :class="{ active: activeAdminTheme === 'follow' }">
          <div class="admin-theme-swatch swatch-follow">
            <span class="swatch-dot"></span>
            <span class="swatch-bar"></span>
            <span class="swatch-chip">Gen-2</span>
          </div>
          <div class="admin-theme-card-body">
            <div class="theme-header">
              <h3 class="theme-title">{{ trans.adminThemeFollowTitle }}</h3>
              <span v-if="activeAdminTheme === 'follow'" class="admin-theme-active-badge">{{ trans.adminThemeActive }}</span>
            </div>
            <p class="theme-desc admin-theme-card-desc">{{ trans.adminThemeFollowDesc }}</p>
            <div class="theme-actions">
              <button
                type="button"
                class="btn btn-sm"
                :class="{ 'btn-primary': activeAdminTheme !== 'follow' }"
                :disabled="applyingAdminTheme === 'follow' || activeAdminTheme === 'follow'"
                @click="applyAdminThemeChoice('follow')"
              >
                {{ applyingAdminTheme === 'follow' ? trans.saving : (activeAdminTheme === 'follow' ? `✓ ${trans.adminThemeActive}` : trans.adminThemeUseThis) }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="theme-custom">
        <div class="theme-custom-header">
          <div>
            <div class="theme-custom-title">{{ trans.adminThemeCustomTitle }}</div>
            <div class="theme-custom-desc">{{ trans.adminThemeCustomDesc }}</div>
          </div>
        </div>
        <div class="theme-custom-form">
          <input
            v-model.trim="customAdminThemeUrl"
            type="text"
            class="form-input"
            placeholder="https://github.com/Author/theme/tree/commitid"
            @keyup.enter="applyCustomAdminTheme"
          >
          <button
            type="button"
            class="btn"
            :disabled="!customAdminThemeUrl || previewingThemeId === '__custom_admin__'"
            @click="previewCustomAdminTheme"
          >👁 {{ previewingThemeId === '__custom_admin__' ? trans.saving : trans.preview }}</button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="!customAdminThemeUrl || applyingAdminTheme === '__custom__'"
            @click="applyCustomAdminTheme"
          >⇄ {{ applyingAdminTheme === '__custom__' ? trans.saving : trans.applyCustomTheme }}</button>
        </div>
      </div>
    </div>

    <div class="settings-section">
      <div class="section-title theme-store-heading"><span>▸</span> {{ trans.visitorThemeSectionTitle }}</div>

      <!-- 第三方主题安全提示 -->
      <div class="warning-box theme-warning mb-4">
        <span class="theme-warning-icon">⚠️</span>
        <div class="theme-warning-text">
          <span class="theme-warning-title">{{ trans.themeStoreWarning }}</span>
          <span class="theme-warning-desc">{{ trans.themeStoreWarningDesc }}</span>
        </div>
      </div>

      <!-- 当前使用的主题 -->
      <div class="theme-current-card mb-4">
        <div class="theme-current-thumb">
          <img
            v-if="currentThemeInfo.cover"
            :src="currentThemeInfo.cover"
            :alt="currentThemeLabel"
            class="theme-current-cover"
            @error="handleCoverError"
          >
          <svg
            v-else
            class="theme-current-placeholder"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="14" rx="2"></rect>
            <path d="M8 21h8M12 18v3"></path>
          </svg>
        </div>
        <div class="theme-current-main">
          <div class="theme-current-title-row">
            <span class="theme-current-name">{{ currentThemeLabel }}</span>
            <span class="theme-inuse-badge">● {{ trans.themeStoreInUse }}</span>
          </div>
          <div class="theme-current-meta">
            <span>{{ currentThemeInfo.builtin ? trans.builtinTheme : trans.themeStoreSourceGithub }}</span>
            <span v-if="currentThemeInfo.commit" class="theme-current-commit">Commit: {{ currentThemeInfo.commit }}</span>
            <span v-if="currentThemeInfo.githubUrl" class="theme-current-source-group">
              <a
                :href="currentThemeInfo.githubUrl"
                class="theme-current-source-link"
                target="_blank"
                rel="noopener noreferrer"
              >↗ GitHub</a>
              <span class="theme-current-hint">{{ trans.themeStoreStarTip }}</span>
            </span>
          </div>
        </div>
        <div v-if="canResetToDefault" class="theme-current-actions">
          <button
            type="button"
            class="btn btn-primary"
            :disabled="applyingThemeId === '__builtin__'"
            @click="clearTheme"
          >↩ {{ trans.themeStoreSwitchDefault }}</button>
        </div>
      </div>

      <div v-if="loading" class="theme-loading">
        <div class="loading-spinner"></div>
        <div class="loading-text">$ {{ trans.themeStoreLoading }}...</div>
      </div>

      <div v-else-if="error" class="danger-box mb-4">
        <div class="flex-center-gap-sm">
          <span class="danger-icon text-xl">❌</span>
          <span class="danger-label">{{ error }}</span>
        </div>
        <button @click="loadThemes" class="btn btn-lg mt-2">↻ {{ trans.refresh }}</button>
      </div>

      <!-- 主题列表工具栏 -->
      <div class="theme-list-toolbar mb-4">
        <div class="theme-list-toolbar-row">
          <h2 class="theme-list-title">{{ trans.themeStoreThemeList }}</h2>
          <span class="theme-list-count">{{ visibleThemes.length }} / {{ themes.length }}</span>
        </div>
        <div class="theme-list-toolbar-row theme-list-controls">
          <div class="sort-control">
            <span class="sort-label">★ {{ trans.themeStoreSortByStars }}</span>
            <button
              type="button"
              class="sort-switch"
              :class="{ on: sortByStars }"
              role="switch"
              :aria-checked="sortByStars ? 'true' : 'false'"
              :aria-label="trans.themeStoreSortByStars"
              @click="sortByStars = !sortByStars"
            ><span class="sort-switch-knob"></span></button>
          </div>
          <input
            v-model.trim="themeSearch"
            type="search"
            class="form-input theme-search"
            :placeholder="trans.themeStoreSearch"
          >
        </div>
      </div>

      <div class="theme-grid">
        <div v-if="!themeSearch" class="theme-card" :class="{ active: isMikusThemeActive }">
          <div class="theme-cover-wrap theme-cover-wrap-mikus">
            <img src="/mikus/loli.gif" alt="Mikus" class="theme-cover theme-cover-mikus" />
            <span v-if="isMikusThemeActive" class="theme-active-badge">● {{ trans.themeStoreInUse }}</span>
          </div>
          <div class="theme-info">
            <div class="theme-header">
              <h3 class="theme-title">Mikus</h3>
            </div>
            <div class="theme-tags">
              <span v-for="tag in mikusThemeTags" :key="tag" class="theme-tag">{{ tag }}</span>
            </div>
            <p class="theme-desc">{{ mikusThemeDescription }}</p>
            <div class="theme-author">by mikus-loli</div>
            <div class="theme-actions">
              <button
                @click="enableMikusTheme"
                class="btn btn-sm"
                :class="{ 'btn-primary': applyingThemeId !== '__mikus_enable__' && !isMikusThemeActive }"
                :disabled="applyingThemeId === '__mikus_enable__' || isMikusThemeActive"
              >✓ {{ applyingThemeId === '__mikus_enable__' ? trans.saving : trans.enable }}</button>
              <button
                @click="disableMikusTheme"
                class="btn btn-sm"
                :class="{ 'btn-primary': applyingThemeId !== '__mikus_disable__' && isMikusThemeActive }"
                :disabled="applyingThemeId === '__mikus_disable__' || !isMikusThemeActive"
              >✕ {{ applyingThemeId === '__mikus_disable__' ? trans.saving : trans.close }}</button>
              <a href="https://github.com/mikus-loli/komari-mikus" target="_blank" rel="noopener noreferrer" class="btn btn-sm">↗ {{ trans.view }}</a>
            </div>
          </div>
        </div>

        <div v-for="theme in visibleThemes" :key="theme.id" class="theme-card" :class="{ active: isCurrentTheme(theme) }">
          <div class="theme-cover-wrap">
            <img :src="theme.cover" :alt="theme.title" class="theme-cover" @error="handleCoverError" />
            <span v-if="isCurrentTheme(theme)" class="theme-active-badge">● {{ trans.themeStoreInUse }}</span>
          </div>
          <div class="theme-info">
            <div class="theme-header">
              <h3 class="theme-title">{{ theme.title }}</h3>
              <span v-if="getSelectedVersion(theme)" class="theme-version">{{ getVersionBadge(getSelectedVersion(theme)) }}</span>
              <a
                v-if="getSafeExternalUrl(theme.url)"
                :href="getSafeExternalUrl(theme.url)"
                class="theme-stars"
                :title="trans.themeStoreStarTip"
                target="_blank"
                rel="noopener noreferrer"
              ><span class="star-ico">★</span><span class="star-count">{{ getStars(theme.stars) }}</span></a>
              <span v-else class="theme-stars" :title="trans.themeStoreStarTip"><span class="star-ico">★</span><span class="star-count">{{ getStars(theme.stars) }}</span></span>
            </div>
            <div v-if="(theme.tags && theme.tags.length) || theme.supports_admin || theme.supports_admin_html" class="theme-tags">
              <span v-if="theme.supports_admin || theme.supports_admin_html" class="theme-tag theme-tag-admin-css">{{ trans.adminThemeSupportsGen2 }}</span>
              <span v-for="tag in (theme.tags || [])" :key="tag" class="theme-tag">{{ tag }}</span>
            </div>
            <p v-if="getThemeDescription(theme)" class="theme-desc">{{ getThemeDescription(theme) }}</p>
            <div v-if="theme.author" class="theme-author">by {{ theme.author }}</div>

            <!-- 版本选择 -->
            <div v-if="theme.versions && theme.versions.length > 0" class="theme-version-selector">
              <label class="version-label">{{ trans.version }}</label>
              <select
                :value="selectedVersions[theme.id] || 0"
                @change="selectVersion(theme.id, $event.target.value)"
                class="version-select"
              >
                <option v-for="(v, idx) in theme.versions" :key="v.commitId || idx" :value="idx">
                  {{ getVersionTitle(v) }}
                </option>
              </select>
            </div>
            <div v-else-if="canLoadThemeVersions(theme)" class="theme-version-selector">
              <button
                @click="loadThemeVersions(theme)"
                class="btn btn-sm version-load-btn"
                :disabled="isThemeVersionsLoading(theme)"
              >{{ isThemeVersionsLoading(theme) ? trans.themeLoadingVersions : trans.themeLoadVersions }}</button>
            </div>

            <!-- 当前选中版本信息 -->
            <div v-if="getSelectedVersion(theme)" class="theme-version-info">
              <div v-if="getSelectedVersion(theme).releaseDate" class="version-date">
                📅 {{ getSelectedVersion(theme).releaseDate }}
              </div>
              <div v-if="getSelectedVersion(theme).changelog" class="version-changelog">
                <div class="changelog-label">{{ trans.changelog }}</div>
                <div class="changelog-content">{{ getSelectedVersion(theme).changelog }}</div>
              </div>
            </div>

            <div class="theme-actions">
              <button
                @click="previewTheme(theme)"
                class="btn btn-sm"
                :disabled="!getSelectedThemeUrl(theme) || previewingThemeId === theme.id"
              >👁 {{ previewingThemeId === theme.id ? trans.saving : trans.preview }}</button>
              <button
                @click="applyTheme(theme)"
                class="btn btn-sm btn-primary"
                :disabled="!getSelectedThemeUrl(theme) || applyingThemeId === theme.id"
              >⇄ {{ applyingThemeId === theme.id ? trans.saving : trans.switchTheme }}</button>
              <button
                v-if="theme.supports_admin || theme.supports_admin_html"
                @click="applyStoreThemeToAdmin(theme)"
                class="btn btn-sm"
                :disabled="!getSelectedThemeUrl(theme) || applyingAdminTheme === theme.id"
              >🎨 {{ applyingAdminTheme === theme.id ? trans.saving : trans.applyToAdminTheme }}</button>
              <a v-if="getSafeExternalUrl(theme.url)" :href="getSafeExternalUrl(theme.url)" target="_blank" rel="noopener noreferrer" class="btn btn-sm">↗ {{ trans.view }}</a>
            </div>
          </div>
        </div>

        <div v-if="themeSearch && !visibleThemes.length" class="theme-empty">{{ trans.themeStoreNoResults }}</div>

        <div v-if="!themeSearch" class="theme-card theme-card-new">
          <div class="theme-cover-wrap theme-cover-wrap-new">
            <div class="theme-new-cover">
              <div class="theme-new-plus">+</div>
              <pre class="theme-new-tree">my-theme/
├── index.html
├── admin.html (Gen-2)
└── assets/</pre>
            </div>
          </div>
          <div class="theme-info">
            <div class="theme-header">
              <h3 class="theme-title">{{ trans.themeStoreCreateTitle }}</h3>
            </div>
            <p class="theme-desc">{{ trans.themeStoreCreateDesc }}</p>
            <div class="theme-actions">
              <a :href="THEME_DEV_DOC_URL" target="_blank" rel="noopener noreferrer" class="btn btn-sm">↗ {{ trans.themeStoreDevDoc }}</a>
              <a :href="THEME_AI_PROMPT_URL" target="_blank" rel="noopener noreferrer" class="btn btn-sm">↗ {{ trans.themeStoreAiPrompt }}</a>
              <a :href="THEME_SUBMIT_URL" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">↗ {{ trans.themeStoreSubmit }}</a>
            </div>
          </div>
        </div>
      </div>

      <!-- 自定义主题 URL（默认折叠） -->
      <div class="theme-custom" :class="{ open: customExpanded }">
        <button
          type="button"
          class="theme-custom-toggle"
          :aria-expanded="customExpanded ? 'true' : 'false'"
          @click="customExpanded = !customExpanded"
        >
          <span class="theme-custom-chevron">▸</span>
          <span class="theme-custom-toggle-text">
            <span class="theme-custom-title">{{ trans.customThemeUrl }}</span>
            <span class="theme-custom-summary">{{ trans.customThemeUrlShortDesc }}</span>
          </span>
        </button>
        <div v-show="customExpanded" class="theme-custom-body">
          <div class="theme-custom-desc">{{ trans.customThemeUrlDesc }}</div>
          <div class="theme-custom-form">
            <input
              v-model.trim="customThemeUrl"
              type="text"
              class="form-input"
              placeholder="https://github.com/Author/theme/tree/commitid"
              @keyup.enter="applyCustomTheme"
            >
            <button
              @click="previewCustomTheme"
              class="btn"
              :disabled="!customThemeUrl || previewingThemeId === '__custom__'"
            >👁 {{ previewingThemeId === '__custom__' ? trans.saving : trans.preview }}</button>
            <button
              @click="applyCustomTheme"
              class="btn btn-primary"
              :disabled="!customThemeUrl || applyingThemeId === '__custom__'"
            >⇄ {{ applyingThemeId === '__custom__' ? trans.saving : trans.applyCustomTheme }}</button>
            <button
              v-if="currentThemeUrl"
              @click="clearTheme"
              class="btn"
              :disabled="applyingThemeId === '__builtin__'"
            >↩ {{ trans.useBuiltinTheme }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, reactive } from 'vue'
import http from '../../../utils/http'
import { currentLang } from '../../../utils/i18n'
import { adminApi } from '../../../utils/api'
import { normalizeDisplayMode } from '../../../utils/displayMode'
import { isMikusThemeEnabled } from '../../../utils/themeOptions'
import { APPEARANCE_FIELDS } from '../../../../utils/settings'

const props = defineProps({
  trans: { type: Object, required: true },
  activeTab: { type: String, default: '' },
  selectedApiIndex: { type: Number, default: 0 },
  currentThemeUrl: { type: String, default: '' },
  currentAdminTheme: { type: String, default: 'builtin' },
  settings: { type: Object, default: () => ({}) }
})

const emit = defineEmits(['theme-applied', 'admin-theme-applied', 'theme-options-applied', 'alert-message'])

const THEME_STORE_URL = 'https://raw.githubusercontent.com/huilang-me/CFSM-Theme-Store/refs/heads/main/themes.json'
const THEME_DEV_DOC_URL = 'https://github.com/huilang-me/CF-Server-Monitor/blob/main/theme-develop.md'
const THEME_AI_PROMPT_URL = 'https://github.com/huilang-me/CF-Server-Monitor/blob/main/theme-ai-prompt.md'
const THEME_SUBMIT_URL = 'https://github.com/huilang-me/CFSM-Theme-Store'
const THEME_STORE_FETCH_TIMEOUT_MS = 8000
const COMMIT_LIMIT = 10
const GITHUB_FETCH_TIMEOUT_MS = 8000
const SAFE_GITHUB_PART = /^[A-Za-z0-9._-]+$/

const themes = ref([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
const sortByStars = ref(false)
const themeSearch = ref('')
const customExpanded = ref(false)
const applyingThemeId = ref('')
const applyingAdminTheme = ref('')
const previewingThemeId = ref('')
const customThemeUrl = ref('')
const customAdminThemeUrl = ref('')
const selectedVersions = reactive({})
const loadingVersions = reactive({})

const activeAdminTheme = computed(() => String(props.currentAdminTheme || props.settings?.admin_theme || 'builtin').trim() || 'builtin')
const currentAdminThemeLabel = computed(() => {
  if (activeAdminTheme.value === 'builtin') return props.trans.adminThemeBuiltinTitle
  if (activeAdminTheme.value === 'follow') return props.trans.adminThemeFollowTitle
  return activeAdminTheme.value
})

const parseThemeOptionsJson = () => {
  const raw = String(props.settings?.theme_options || '').trim()
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : {}
  } catch (_) {
    return {}
  }
}

const isMikusThemeActive = computed(() => isMikusThemeEnabled(parseThemeOptionsJson()))

const getStars = (value) => {
  const stars = Number(value)
  return Number.isFinite(stars) && stars >= 0 ? stars : 0
}

const getCommitId = (value) => {
  const commit = String(value || '').trim()
  return /^[a-f0-9]{40}$/i.test(commit) ? commit.slice(0, 7) : ''
}

// 当前主题信息卡：名称、来源、Commit、缩略图与 GitHub 入口全部由现有数据派生，
// 不再展示冗长的完整 URL。
const currentThemeInfo = computed(() => {
  if (isMikusThemeActive.value) {
    return { name: 'Mikus', cover: '/mikus/loli.gif', builtin: true, commit: '', githubUrl: '' }
  }

  const themeUrl = String(props.currentThemeUrl || '').trim()
  if (!themeUrl) {
    return { name: props.trans.builtinTheme, cover: '', builtin: true, commit: '', githubUrl: '' }
  }

  const source = getGithubRepoParts({ url: themeUrl })
  const matched = themes.value.find(theme => isCurrentTheme(theme)) || themes.value.find(theme => {
    const target = getGithubRepoParts(theme)
    return !!(source && target && source.owner === target.owner && source.repo === target.repo)
  })
  const selectedVersion = matched ? getSelectedVersion(matched) : null

  return {
    name: matched?.title || source?.repo || props.trans.builtinTheme,
    cover: matched?.cover || '',
    builtin: false,
    commit: getCommitId(source?.ref) || getCommitId(selectedVersion?.commitId),
    githubUrl: source
      ? `https://github.com/${source.owner}/${source.repo}`
      : (matched ? getSafeExternalUrl(matched.url) : getSafeExternalUrl(themeUrl))
  }
})

const currentThemeLabel = computed(() => currentThemeInfo.value.name)
const canResetToDefault = computed(() => !!props.currentThemeUrl || isMikusThemeActive.value)
const mikusThemeTags = computed(() => [props.trans.mikusThemeTagBuiltin, 'Mikus', props.trans.mikusThemeTagSakura])
const mikusThemeDescription = computed(() => props.trans.mikusThemeDescription)

const themeMatchesSearch = (theme) => {
  const query = String(themeSearch.value || '').trim().toLocaleLowerCase()
  if (!query) return true

  const searchable = [
    theme.title,
    theme.id,
    theme.author,
    getThemeDescription(theme),
    ...(Array.isArray(theme.tags) ? theme.tags : []),
    getSafeExternalUrl(theme.url)
  ].filter(Boolean).join(' ').toLocaleLowerCase()
  return searchable.includes(query)
}

// 默认保持主题 JSON 的原始顺序；开启开关后沿用现有 stars 字段降序排列。
// 主题数据没有更新时间字段，因此不提供“最近更新”，避免伪造排序依据。
const visibleThemes = computed(() => {
  const filtered = themes.value.filter(themeMatchesSearch)
  if (!sortByStars.value) return filtered
  return [...filtered].sort((a, b) => getStars(b.stars) - getStars(a.stars))
})

// Derive the appearance payload from the shared APPEARANCE_FIELDS constant so it
// always stays in sync with the backend. The theme store re-sends appearance on
// every apply/switch/Mikus toggle, and the backend overwrites the whole
// appearance_options row — any omitted field would be wiped (e.g. custom_bg_mobile).
// NOTE: this relies on props.settings carrying the current value for every field in
// APPEARANCE_FIELDS. If a field is added to APPEARANCE_FIELDS later, make sure it is
// also populated in the get_settings mapping in views/admin/index.vue, otherwise it
// will be sent as '' here and effectively reset on save.
const buildAppearanceSettings = (themeOptions) => {
  const source = props.settings || {}
  const settings = {}
  for (const field of APPEARANCE_FIELDS) {
    if (field === 'theme_options') continue
    settings[field] = source[field] ?? ''
  }
  settings.display_mode = normalizeDisplayMode(source.display_mode)
  settings.appearance_options = {
    theme_options: themeOptions
  }
  return settings
}

const initSelectedVersions = (reset = false) => {
  themes.value.forEach(theme => {
    if (theme.id && theme.versions && theme.versions.length > 0 && (reset || selectedVersions[theme.id] == null)) {
      selectedVersions[theme.id] = 0
    }
  })
}

const getThemeStoreNetworkError = () => {
  return props.trans.themeStoreNetworkError ||
    'Unable to load the theme store. Please check network access to raw.githubusercontent.com and api.github.com, then retry.'
}

const getThemeStoreLoadFailed = () => {
  return props.trans.themeStoreLoadFailed || 'Failed to load theme store'
}

const showThemeMessage = (message) => {
  if (message) emit('alert-message', message)
}

const normalizeThemeStore = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { schema: 1, themes: [] }
  }

  return {
    ...data,
    schema: data.schema || 1,
    themes: Array.isArray(data.themes) ? data.themes : []
  }
}

const fetchThemeStoreFromRaw = async () => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), THEME_STORE_FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(THEME_STORE_URL, {
      signal: controller.signal,
      cache: 'no-cache'
    })
    if (!res.ok) throw new Error(`raw.githubusercontent.com ${res.status}`)

    return normalizeThemeStore(await res.json())
  } finally {
    clearTimeout(timeout)
  }
}

const fetchThemeStore = async () => {
  const result = await http.get('/theme')
  if (!result.error) return normalizeThemeStore(result.data)

  return fetchThemeStoreFromRaw()
}

const loadThemes = async () => {
  if (loading.value) return

  loading.value = true
  error.value = ''
  try {
    const themeStore = await fetchThemeStore()
    themes.value = themeStore.themes
    
    // 初始化选中版本为最新版本（索引0）
    initSelectedVersions(true)
    loaded.value = true
  } catch (e) {
    error.value = getThemeStoreLoadFailed()
    showThemeMessage(getThemeStoreNetworkError())
    loaded.value = false
  } finally {
    loading.value = false
  }
}

const getLatestVersion = (theme) => {
  if (!theme.versions || !theme.versions.length) return null
  return theme.versions[0]
}

const getSelectedVersion = (theme) => {
  if (!theme.versions || !theme.versions.length) return null
  const idx = selectedVersions[theme.id] || 0
  return theme.versions[idx] || null
}

const selectVersion = (themeId, idx) => {
  selectedVersions[themeId] = parseInt(idx)
}

const getVersionTitle = (version) => {
  return version?.title || version?.commitId || ''
}

const getVersionBadge = (version) => {
  const shortVersion = String(version?.short_version || version?.shortVersion || '').trim()
  if (shortVersion) return shortVersion

  const commitId = String(version?.commitId || '').trim()
  if (/^[a-f0-9]{40}$/i.test(commitId)) return commitId.slice(0, 7)

  return commitId
}

const normalizeThemeStoreUrl = (value) => {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') return ''
    if (url.username || url.password || url.search || url.hash) return ''

    const parts = url.pathname.split('/').filter(Boolean)
    const ref = parts[3]
    if (
      parts.length < 4 ||
      parts[2] !== 'tree' ||
      !/^[A-Za-z0-9._-]+$/.test(parts[0]) ||
      !/^[A-Za-z0-9._-]+$/.test(parts[1]) ||
      !/^[A-Za-z0-9._-]+$/.test(ref) ||
      parts.some(part => part === '.' || part === '..' || /[%\\]/.test(part))
    ) {
      return ''
    }

    return `https://github.com/${parts.join('/')}`
  } catch (_) {
    return ''
  }
}

const normalizeBranchName = (value) => {
  if (typeof value !== 'string') return ''
  const branch = value.trim()
  if (!branch || /[\0\r\n]/.test(branch)) return ''
  return branch
}

const getGithubCommitSource = (theme) => {
  if (!theme || typeof theme.url !== 'string' || !theme.url.trim()) return null

  try {
    const parsed = new URL(theme.url.trim())
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return null
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null

    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    if (parts.length > 2 && parts[2] !== 'tree') return null

    const owner = parts[0]
    const repo = parts[1].replace(/\.git$/i, '')
    if (!SAFE_GITHUB_PART.test(owner) || !SAFE_GITHUB_PART.test(repo)) return null

    const branch = normalizeBranchName(theme.branch) ||
      (parts[2] === 'tree' && parts.length === 4 ? normalizeBranchName(parts[3]) : '')
    if (!branch) return null

    return {
      owner,
      repo,
      branch,
      repoUrl: `https://github.com/${owner}/${repo}`
    }
  } catch (_) {
    return null
  }
}

const getCommitDate = (commit) => {
  const value = commit?.commit?.author?.date || commit?.commit?.committer?.date || ''
  if (typeof value !== 'string') return ''
  return value.split('T')[0] || ''
}

const getCommitSummary = (commit) => {
  const message = commit?.commit?.message
  if (typeof message !== 'string') return ''
  return message.split('\n')[0].trim()
}

const buildCommitVersion = (repoUrl, commit) => {
  const sha = typeof commit?.sha === 'string' ? commit.sha.trim() : ''
  if (!/^[a-f0-9]{40}$/i.test(sha)) return null

  const releaseDate = getCommitDate(commit)
  const summary = getCommitSummary(commit) || `commit ${sha.slice(0, 7)}`
  const title = releaseDate ? `${summary} to ${releaseDate}` : summary

  return {
    short_version: sha.slice(0, 7),
    title,
    releaseDate,
    changelog: summary,
    commitId: sha,
    theme_url: `${repoUrl}/tree/${sha}`
  }
}

const fetchThemeCommitVersions = async (theme) => {
  const source = getGithubCommitSource(theme)
  if (!source) return { versions: [], failed: false }

  try {
    const apiUrl = new URL(`https://api.github.com/repos/${source.owner}/${source.repo}/commits`)
    apiUrl.searchParams.set('sha', source.branch)
    apiUrl.searchParams.set('per_page', String(COMMIT_LIMIT))

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), GITHUB_FETCH_TIMEOUT_MS)
    try {
      const res = await fetch(apiUrl.href, { signal: controller.signal })
      if (!res.ok) return { versions: [], failed: true }

      const commits = await res.json()
      if (!Array.isArray(commits)) return { versions: [], failed: true }

      const versions = commits
        .map(commit => buildCommitVersion(source.repoUrl, commit))
        .filter(Boolean)

      return { versions, failed: versions.length === 0 }
    } finally {
      clearTimeout(timeout)
    }
  } catch (_) {
    return { versions: [], failed: true }
  }
}

const getThemeVersionKey = (theme) => {
  return String(theme?.id || theme?.url || theme?.title || '')
}

const isThemeVersionsLoading = (theme) => {
  return !!loadingVersions[getThemeVersionKey(theme)]
}

const canLoadThemeVersions = (theme) => {
  return !(theme?.versions && theme.versions.length > 0) && !!getGithubCommitSource(theme)
}

const updateThemeVersions = (theme, versions) => {
  const index = themes.value.findIndex(item => item === theme || (theme?.id && item.id === theme.id))
  if (index < 0) return

  const nextThemes = [...themes.value]
  nextThemes[index] = {
    ...nextThemes[index],
    versions
  }
  themes.value = nextThemes

  if (nextThemes[index].id) {
    selectedVersions[nextThemes[index].id] = 0
  }
}

const loadThemeVersions = async (theme) => {
  if (!canLoadThemeVersions(theme)) return

  const key = getThemeVersionKey(theme)
  if (!key || loadingVersions[key]) return

  loadingVersions[key] = true
  try {
    const result = await fetchThemeCommitVersions(theme)
    if (result.failed || !result.versions.length) {
      showThemeMessage(getThemeStoreNetworkError())
      return
    }

    updateThemeVersions(theme, result.versions)
  } finally {
    loadingVersions[key] = false
  }
}

const getGithubRepoParts = (theme) => {
  const url = getSafeExternalUrl(theme?.url)
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (parsed.hostname !== 'github.com') return null
    const [owner, repo, tree, ref] = parsed.pathname.split('/').filter(Boolean)
    if (!owner || !repo) return null
    return { owner, repo: repo.replace(/\.git$/i, ''), ref: tree === 'tree' ? (ref || '') : '' }
  } catch (_) {
    return null
  }
}

const getVersionThemeUrl = (theme, version) => {
  const directUrl = normalizeThemeStoreUrl(
    version?.theme_url || ''
  )
  if (directUrl) return directUrl

  const repo = getGithubRepoParts(theme)
  const commitSha = String(version?.commitId || '').trim()
  if (repo && /^[a-f0-9]{40}$/i.test(commitSha)) {
    return `https://github.com/${repo.owner}/${repo.repo}/tree/${commitSha}`
  }

  return ''
}

const getSelectedThemeUrl = (theme) => {
  return getVersionThemeUrl(theme, getSelectedVersion(theme))
}

const isCurrentTheme = (theme) => {
  return props.currentThemeUrl && props.currentThemeUrl === getSelectedThemeUrl(theme)
}

const previewThemeUrl = async (themeUrl, previewingId, scope = 'visitor') => {
  if (!themeUrl) {
    return
  }

  if (previewingThemeId.value) return
  previewingThemeId.value = previewingId
  try {
    const result = await adminApi({
      action: 'start_theme_preview',
      theme_url: themeUrl,
      scope
    }, props.selectedApiIndex)

    if (result.error) {
      showThemeMessage(props.trans[result.error] || result.error || props.trans.themeApplyFailed)
      return
    }

    const previewUrl = result.data?.preview_url
    if (!previewUrl) {
      showThemeMessage(props.trans.themeApplyFailed)
      return
    }

    window.open(previewUrl, '_blank', 'noopener,noreferrer')
  } catch (e) {
    showThemeMessage(e.message || props.trans.themeApplyFailed)
  } finally {
    previewingThemeId.value = ''
  }
}

const previewTheme = async (theme) => {
  await previewThemeUrl(getSelectedThemeUrl(theme), theme.id)
}

const getCustomThemeUrl = () => {
  return normalizeThemeStoreUrl(customThemeUrl.value)
}

const previewCustomTheme = async () => {
  const themeUrl = getCustomThemeUrl()
  if (!themeUrl) {
    showThemeMessage(props.trans.invalidThemeUrl)
    return
  }
  customThemeUrl.value = themeUrl
  await previewThemeUrl(themeUrl, '__custom__')
}

const saveThemeUrl = async (themeUrl, applyingId) => {
  if (applyingThemeId.value) return

  applyingThemeId.value = applyingId
  try {
    const themeOptions = parseThemeOptionsJson()
    delete themeOptions.mikus

    const result = await adminApi({
      action: 'save_settings',
      settings: {
        ...buildAppearanceSettings(themeOptions),
        theme_url: themeUrl
      }
    }, props.selectedApiIndex)

    if (result.error) {
      showThemeMessage(props.trans[result.error] || result.error || props.trans.themeApplyFailed)
      return
    }

    emit('theme-applied', themeUrl)
    emit('theme-options-applied', themeOptions)
    showThemeMessage(
      getSafeExternalUrl(themeUrl) ? props.trans.themeAppliedStarTip : props.trans.themeApplied
    )
  } catch (e) {
    showThemeMessage(e.message || props.trans.themeApplyFailed)
  } finally {
    applyingThemeId.value = ''
  }
}

const saveMikusTheme = async (enabled, applyingId) => {
  if (applyingThemeId.value) return

  applyingThemeId.value = applyingId
  try {
    const themeOptions = parseThemeOptionsJson()
    if (enabled) {
      themeOptions.mikus = 1
    } else {
      delete themeOptions.mikus
    }

    const result = await adminApi({
      action: 'save_settings',
      settings: {
        ...buildAppearanceSettings(themeOptions),
        theme_url: ''
      }
    }, props.selectedApiIndex)

    if (result.error) {
      showThemeMessage(props.trans[result.error] || result.error || props.trans.themeApplyFailed)
      return
    }

    emit('theme-applied', '')
    emit('theme-options-applied', themeOptions)
    showThemeMessage(props.trans.themeApplied)
  } catch (e) {
    showThemeMessage(e.message || props.trans.themeApplyFailed)
  } finally {
    applyingThemeId.value = ''
  }
}

const enableMikusTheme = async () => {
  if (isMikusThemeActive.value) return
  await saveMikusTheme(true, '__mikus_enable__')
}

const disableMikusTheme = async () => {
  if (!isMikusThemeActive.value) return
  await saveMikusTheme(false, '__mikus_disable__')
}

const applyTheme = async (theme) => {
  const themeUrl = getSelectedThemeUrl(theme)
  if (!themeUrl) {
    return
  }
  await saveThemeUrl(themeUrl, theme.id)
}

const applyCustomTheme = async () => {
  const themeUrl = getCustomThemeUrl()
  if (!themeUrl) {
    showThemeMessage(props.trans.invalidThemeUrl)
    return
  }
  customThemeUrl.value = themeUrl
  await saveThemeUrl(themeUrl, '__custom__')
}

const saveAdminThemeChoice = async (targetValue, applyingKey) => {
  if (applyingAdminTheme.value) return
  applyingAdminTheme.value = applyingKey
  try {
    const result = await adminApi({
      action: 'save_admin_theme',
      admin_theme: targetValue
    }, props.selectedApiIndex)

    if (result.error) {
      showThemeMessage(props.trans[result.error] || result.error || props.trans.themeApplyFailed)
      return
    }

    const applied = result.data?.admin_theme || targetValue
    emit('admin-theme-applied', applied)
    showThemeMessage(props.trans.adminThemeApplied)
  } catch (e) {
    showThemeMessage(e.message || props.trans.themeApplyFailed)
  } finally {
    applyingAdminTheme.value = ''
  }
}

const applyAdminThemeChoice = async (choice) => {
  if (activeAdminTheme.value === choice) return
  await saveAdminThemeChoice(choice, choice)
}

const previewCustomAdminTheme = async () => {
  const normalizedUrl = normalizeThemeStoreUrl(customAdminThemeUrl.value)
  if (!normalizedUrl) {
    showThemeMessage(props.trans.invalidAdminTheme)
    return
  }
  customAdminThemeUrl.value = normalizedUrl
  await previewThemeUrl(normalizedUrl, '__custom_admin__', 'admin')
}

const applyCustomAdminTheme = async () => {
  const normalizedUrl = normalizeThemeStoreUrl(customAdminThemeUrl.value)
  if (!normalizedUrl) {
    showThemeMessage(props.trans.invalidAdminTheme)
    return
  }
  customAdminThemeUrl.value = normalizedUrl
  await saveAdminThemeChoice(normalizedUrl, '__custom__')
}

const applyStoreThemeToAdmin = async (theme) => {
  const themeUrl = getSelectedThemeUrl(theme)
  if (!themeUrl) return
  await saveAdminThemeChoice(themeUrl, theme.id)
}

const clearTheme = async () => {
  await saveThemeUrl('', '__builtin__')
}

const getThemeDescription = (theme) => {
  const description = theme?.description
  if (!description || typeof description !== 'object' || Array.isArray(description)) {
    return ''
  }

  const keys = currentLang.value === 'zh'
    ? ['zh-CN', 'en']
    : [currentLang.value, 'en', 'zh-CN']

  for (const key of keys) {
    if (typeof description[key] === 'string' && description[key].trim()) {
      return description[key]
    }
  }

  return Object.values(description).find(value => typeof value === 'string' && value.trim()) || ''
}

const getSafeExternalUrl = (value) => {
  if (typeof value !== 'string' || !value.trim()) {
    return ''
  }

  try {
    const url = new URL(value.trim())
    return ['http:', 'https:'].includes(url.protocol) ? url.href : ''
  } catch (_) {
    return ''
  }
}

const handleCoverError = (e) => {
  e.target.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 225"><rect fill="%231a1a2e" width="400" height="225"/><text fill="%23666" font-family="monospace" font-size="16" x="200" y="112" text-anchor="middle">No Preview</text></svg>'
}

watch(
  () => props.activeTab,
  (activeTab) => {
    if (activeTab === 'themeStore' && !loaded.value) {
      loadThemes()
    }
  },
  { immediate: true }
)

watch(
  () => props.currentThemeUrl,
  (themeUrl) => {
    customThemeUrl.value = themeUrl || ''
  },
  { immediate: true }
)

watch(
  activeAdminTheme,
  (value) => {
    customAdminThemeUrl.value = value.startsWith('https://github.com/') ? value : ''
  },
  { immediate: true }
)
</script>

<style scoped>
.theme-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 40px 0;
}

/* 安全提示：单行内完成图标 / 标题 / 说明的层级，减少高度 */
.theme-warning {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 12px;
}

.theme-warning-icon {
  flex: none;
  font-size: 14px;
  line-height: 1.5;
}

.theme-warning-text {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}

.theme-warning-title {
  color: var(--accent-yellow);
  font-weight: 600;
  font-size: 12px;
}

.theme-warning-desc {
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

/* 当前主题信息卡 */
.theme-current-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-card);
}

.theme-current-thumb {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 4px;
  background: var(--bg-secondary);
}

.theme-current-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.theme-current-placeholder {
  width: 28px;
  height: 28px;
  color: var(--text-secondary);
  opacity: 0.55;
}

.theme-current-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.theme-current-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.theme-current-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.theme-inuse-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--accent-green);
  border-radius: 999px;
  color: var(--accent-green);
  font-size: 11px;
  white-space: nowrap;
}

.theme-current-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--text-secondary);
}

.theme-current-commit {
  font-family: var(--terminal-font);
}

.theme-current-source-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  min-width: 0;
}

.theme-current-source-link {
  color: var(--accent-green);
  text-decoration: none;
  white-space: nowrap;
}

.theme-current-source-link:hover {
  text-decoration: underline;
}

.theme-current-hint {
  color: var(--text-secondary);
  opacity: 0.8;
}

.theme-current-actions {
  flex: none;
  display: flex;
  align-items: center;
}

.theme-current-actions .btn {
  white-space: nowrap;
}

/* 主题列表工具栏 */
.theme-list-toolbar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-card);
}

.theme-list-toolbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.theme-list-controls {
  justify-content: flex-start;
  gap: 8px;
}

.theme-list-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.theme-list-count {
  font-family: var(--terminal-font);
  font-size: 12px;
  color: var(--text-secondary);
}

.theme-search {
  flex: 1;
  max-width: 360px;
}

.sort-control {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

.sort-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.sort-switch {
  position: relative;
  width: 34px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-secondary);
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
}

.sort-switch.on {
  background: var(--accent-green);
  border-color: var(--accent-green);
}

.sort-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--text-secondary);
  transition: transform 0.2s, background 0.2s;
}

.sort-switch.on .sort-switch-knob {
  transform: translateX(16px);
  background: #fff;
}

.sort-switch:focus-visible {
  outline: 2px solid var(--accent-green);
  outline-offset: 2px;
}

/* 自定义主题 URL：默认折叠 */
.theme-custom {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-card);
  overflow: hidden;
}

.theme-custom-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.theme-custom-toggle:hover {
  background: var(--bg-hover);
}

.theme-custom-toggle:focus-visible {
  outline: 2px solid var(--accent-green);
  outline-offset: -2px;
}

.theme-custom-chevron {
  flex: none;
  color: var(--accent-green);
  font-size: 12px;
  transition: transform 0.15s ease;
}

.theme-custom.open .theme-custom-chevron {
  transform: rotate(90deg);
}

.theme-custom-toggle-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.theme-custom-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.theme-custom-summary {
  font-size: 12px;
  color: var(--text-secondary);
}

.theme-custom-body {
  padding: 0 12px 12px;
}

.theme-custom-desc {
  margin-bottom: 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.theme-custom-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.theme-custom-form .form-input {
  flex: 1 1 280px;
  min-width: 0;
}

/* 主题网格与卡片 */
.theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
  gap: 14px;
  margin-bottom: 16px;
}

.theme-card {
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
  transition: border-color 0.2s, background 0.2s;
}

.theme-card:hover {
  border-color: var(--border-active);
  background: var(--bg-hover);
}

.theme-card.active {
  border-color: var(--accent-green);
}

.theme-cover-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border-color);
}

.theme-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.theme-active-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 3px 8px;
  border: 1px solid var(--accent-green);
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.65);
  color: var(--accent-green);
  font-size: 11px;
  white-space: nowrap;
}

.theme-cover-wrap-mikus {
  background: linear-gradient(135deg, rgba(255, 183, 197, 0.18), rgba(77, 166, 255, 0.12));
}

.theme-cover-mikus {
  object-fit: contain;
  padding: 14px;
}

.theme-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 12px;
}

.theme-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.theme-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.theme-version {
  flex: none;
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--bg-hover);
  color: var(--text-secondary);
  font-size: 11px;
  font-family: var(--terminal-font);
}

.theme-stars {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--accent-yellow);
  font-size: 12px;
  font-family: var(--terminal-font);
  text-decoration: none;
  white-space: nowrap;
}

a.theme-stars:hover .star-count {
  color: var(--accent-yellow);
}

.theme-stars .star-count {
  color: var(--text-primary);
  font-weight: 600;
}

.theme-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.theme-tag {
  padding: 2px 7px;
  border: 1px solid var(--border-color);
  border-radius: 3px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 10px;
  font-family: var(--terminal-font);
}

.theme-desc {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.theme-author {
  margin-bottom: 10px;
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.7;
}

.theme-version-selector {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.version-label {
  flex: none;
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
}

.version-select {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  border-radius: 3px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: 11px;
  font-family: var(--terminal-font);
  cursor: pointer;
}

.version-select:focus {
  outline: none;
  border-color: var(--accent-green);
}

.version-load-btn {
  width: 100%;
}

.theme-version-info {
  margin-bottom: 10px;
  padding: 6px 8px;
  border-radius: 4px;
  background: var(--bg-hover);
  font-size: 11px;
}

.version-date {
  margin-bottom: 4px;
  color: var(--text-secondary);
}

.changelog-label {
  margin-bottom: 2px;
  color: var(--accent-green);
  font-weight: 500;
}

.changelog-content {
  color: var(--text-secondary);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.theme-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 4px;
}

.theme-actions .btn {
  flex: 1 1 90px;
  text-align: center;
  text-decoration: none;
}

.theme-card-new {
  border-style: dashed;
}

.theme-card-new:hover {
  border-color: var(--accent-green);
}

.theme-cover-wrap-new {
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
}

.theme-new-cover {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.theme-new-plus {
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--accent-green);
  border-radius: 50%;
  color: var(--accent-green);
  font-size: 20px;
  line-height: 1;
  opacity: 0.8;
}

.theme-new-tree {
  margin: 0;
  color: var(--text-secondary);
  font-family: var(--terminal-font);
  font-size: 11px;
  line-height: 1.6;
  opacity: 0.75;
}

.theme-card-new .theme-desc {
  -webkit-line-clamp: 4;
}

.admin-theme-section {
  margin-bottom: 18px;
}

.admin-theme-section .theme-store-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-card);
}

.admin-theme-section .theme-current {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.admin-theme-section .theme-current-label {
  font-size: 11px;
  color: var(--text-secondary);
}

.admin-theme-section .theme-current-value {
  font-size: 12px;
  color: var(--text-primary);
  font-family: var(--terminal-font);
  word-break: break-all;
}

.admin-theme-section .theme-custom {
  padding: 12px;
}

.admin-theme-section .theme-custom-header {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.admin-theme-intro {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.6;
}

.admin-theme-fallback-note {
  font-size: 11px;
  color: var(--text-secondary);
}

.admin-theme-fallback-note code {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--bg-hover, rgba(255, 255, 255, 0.06));
  color: var(--accent-green);
}

.admin-theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 14px;
}

.admin-theme-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card);
  overflow: hidden;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.admin-theme-card:hover,
.admin-theme-card.active {
  border-color: var(--accent-green);
}

.admin-theme-swatch {
  height: 54px;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--border-color);
}

.swatch-builtin {
  background: linear-gradient(135deg, #0a0e14 0%, #151b26 100%);
}

.swatch-builtin .swatch-dot { background: #00d4aa; }
.swatch-builtin .swatch-bar { background: rgba(0, 212, 170, 0.28); }
.swatch-builtin .swatch-chip { color: #00d4aa; background: rgba(0, 212, 170, 0.14); border: 1px solid rgba(0, 212, 170, 0.35); }

.swatch-emerald {
  background: radial-gradient(circle at top left, rgba(16, 185, 129, 0.28), transparent 62%), linear-gradient(135deg, #f8fafc 0%, #ffffff 100%);
}

.swatch-emerald .swatch-dot { background: #059669; }
.swatch-emerald .swatch-bar { background: rgba(5, 150, 105, 0.22); }
.swatch-emerald .swatch-chip { color: #047857; background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.35); }

.swatch-follow {
  background: linear-gradient(135deg, rgba(77, 166, 255, 0.18) 0%, rgba(16, 185, 129, 0.18) 100%);
}

.swatch-follow .swatch-dot { background: #38bdf8; }
.swatch-follow .swatch-bar { background: rgba(56, 189, 248, 0.28); }
.swatch-follow .swatch-chip { color: var(--text-primary); background: rgba(148, 163, 184, 0.18); border: 1px solid var(--border-color); }

.swatch-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.swatch-bar {
  height: 8px;
  flex: 1;
  border-radius: 999px;
}

.swatch-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  font-family: var(--terminal-font);
}

.admin-theme-card-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  padding: 12px 14px;
}

.admin-theme-card-desc {
  -webkit-line-clamp: 3;
  flex: 1;
}

.admin-theme-active-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.16);
  color: var(--accent-green);
}

.theme-tag-admin-css {
  background: var(--accent-blue, #3b82f6);
}

.theme-empty {
  grid-column: 1 / -1;
  padding: 28px 12px;
  border: 1px dashed var(--border-color);
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
}

@media (max-width: 720px) {
  .admin-theme-section .theme-store-toolbar,
  .theme-list-toolbar-row,
  .theme-list-controls {
    align-items: stretch;
    flex-direction: column;
    gap: 8px;
  }

  .theme-list-toolbar-row:first-child {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .theme-search {
    width: 100%;
    max-width: none;
  }

  .sort-control {
    justify-content: space-between;
  }

  .theme-current-card {
    flex-wrap: wrap;
  }

  .theme-current-actions,
  .theme-current-actions .btn {
    width: 100%;
  }

  .theme-actions {
    flex-wrap: nowrap;
  }

  .theme-actions .btn {
    flex: 1 1 0;
    min-width: 0;
    padding: 6px 4px;
  }

  .theme-custom-form .form-input {
    flex-basis: 100%;
  }
}
</style>
