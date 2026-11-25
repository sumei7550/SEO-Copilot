# 埋点表

基于 2026-11-24 的仓库源码整理。表中事件已接入代码，不代表已在 Mixpanel 或 GA4 后台核对到数据。事件名保持代码原值，便于筛选和对账。

## 插件

发送平台：Mixpanel。仅生产构建且配置 `VITE_MIXPANEL_TOKEN` 时发送。所有插件事件自动带 `product_surface=extension`、`environment=production`、`extension_version`；关闭自动采集与自动页面浏览，事件即时发送。插件事件的自定义属性未传扫描页面 URL 或页面正文；Mixpanel SDK 仍可能附加扩展内部页面 URL、浏览器等默认属性。

| 事件名 | 含义与触发时机 | 事件属性（不含公共属性） | 代码位置 |
| --- | --- | --- | --- |
| `ext_onboarding_viewed` | Welcome 页面首次展示 | 无 | `src/welcome/Welcome.tsx` |
| `ext_sidepanel_opened` | Side Panel 页面挂载 | 无 | `src/popup/App.tsx` |
| `ext_scan_started` | 用户发起扫描，扫描状态成功建立 | 扫描公共字段¹ | `src/popup/App.tsx` |
| `ext_scan_completed` | 扫描完成且结果进入当前报告 | 扫描公共字段¹、`score`、`issue_count`、`critical_count`、`warning_count`、`info_count`；重扫时另有 `previous_score`、`score_delta` | `src/popup/App.tsx` |
| `ext_scan_failed` | 权限或扫描阶段失败，且当前扫描状态被标记失败 | 扫描公共字段¹、`error_code`、`failure_stage` | `src/popup/App.tsx` |
| `ext_unsupported_page` | 扫描失败原因是 `unscannable-tab` | 扫描公共字段¹、`error_code`、`failure_stage` | `src/popup/App.tsx` |
| `ext_report_viewed` | 当前扫描报告首次展示；预览报告不计 | 扫描公共字段¹、`entry_point=sidepanel`、`issue_count` | `src/popup/App.tsx` |
| `ext_issue_expanded` | 展开支持 AI Fix 的问题详情 | `issue_type`、`severity` | `src/components/IssueList.tsx` |
| `ext_ai_fix_requested` | 发起或重新生成 AI 建议 | `fix_type`、`issue_type` | `src/components/AiFixPanel.tsx` |
| `ext_ai_fix_succeeded` | AI 建议返回成功 | `fix_type`、`issue_type`、`recommendation_count` | `src/components/AiFixPanel.tsx` |
| `ext_ai_fix_failed` | AI 建议请求失败 | `fix_type`、`issue_type`、`error_code` | `src/components/AiFixPanel.tsx` |
| `ext_recommendation_selected` | 切换选中的 AI 建议 | `fix_type`、`recommendation_index`（从 0 开始） | `src/components/AiFixPanel.tsx` |
| `ext_recommendation_copied` | 成功复制所选 AI 建议 | `fix_type`、`recommendation_index`（从 0 开始） | `src/components/AiFixPanel.tsx` |
| `ext_popup_opened` | Popup 挂载 | 无 | `src/popup/PopupApp.tsx` |
| `ext_popup_page_read_completed` | Popup 当前页面读取成功（含会话缓存） | `read_source`、`result_source`（`live`/`cache`） | `src/popup/PopupApp.tsx` |
| `ext_popup_page_read_failed` | Popup 当前页面读取失败；过期请求不计 | `read_source`、`error_code`（枚举） | `src/popup/PopupApp.tsx` |
| `ext_popup_tool_selected` | 主动切换 Popup 工具；默认 Content 不计点击 | `tool` | `src/popup/PopupApp.tsx` |
| `ext_popup_audit_opened` | Popup 打开 SEO Audit，且所需意图排队成功 | `source`、`category`、可选 `issue_type` | `src/popup/PopupApp.tsx` |
| `ext_popup_audit_open_failed` | Popup 打开 SEO Audit 或问题定位失败 | `source`、`category`、可选 `issue_type`、`error_code` | `src/popup/PopupApp.tsx` |
| `ext_popup_access_requested` | 从 Popup 元数据卡片请求站点权限 | 无 | `src/popup/PopupApp.tsx` |
| `ext_popup_access_resolved` | Popup 站点权限请求结束 | `result`（`granted`/`denied`/`error`） | `src/popup/PopupApp.tsx` |
| `ext_popup_content_copied` | Popup 成功复制元数据或标题 TSV | `field`（`title`/`metaDescription`/`url`/`headings`） | `src/components/QuickMetadataCard.tsx`、`src/popup/PopupToolViews.tsx` |
| `ext_image_status_refreshed` | Popup 图片状态刷新结束 | `image_count`、`checked_count`、`status` | `src/popup/PopupToolViews.tsx` |
| `ext_images_exported` | Popup 生成图片 CSV 并触发下载 | `image_count` | `src/popup/PopupToolViews.tsx` |
| `ext_image_filter_changed` | Popup 图片筛选变化 | `filter`、`value`（枚举） | `src/popup/PopupToolViews.tsx` |
| `ext_audit_category_selected` | SEO Audit 中主动选择分类或返回全部 | `category`、`visible_issue_count` | `src/report/Report.tsx` |

¹ 扫描公共字段：`scan_type`（`first`/`rescan`）、`entry_point`（`sidepanel`/`popup_to_sidepanel`）、`is_first_scan`、`onboarding_seen`、`site_permission_required`、`site_permission_granted`。`site_permission_granted` 在 `ext_scan_started` 时反映发起前状态，在完成或失败事件中反映后续状态；不能直接把开始事件中的 `false` 当作最终拒绝授权。

## 官网

官网统计需用户先接受统计同意。Mixpanel 需生产环境且配置 `NEXT_PUBLIC_MIXPANEL_TOKEN`；GA4 在同意后加载。拒绝或撤回同意会阻止后续事件。官网 Mixpanel 普通事件自动带 `product_surface=website`、`environment=production`；页面浏览事件走 Mixpanel `track_pageview`，其属性口径单列如下。官网事件可能带页面路径、官网 URL、来源页及 SDK 默认浏览器信息。

| Mixpanel 事件名 | GA4 事件名 | 含义与触发时机 | 显式事件属性 | 代码位置 |
| --- | --- | --- | --- | --- |
| Mixpanel 页面浏览事件（`track_pageview`） | `page_view`（gtag 自动处理） | 同意后首次进入页面或路由路径变化 | Mixpanel：`page_path`、`locale`；GA4：由 gtag 配置处理 | `website/src/components/SiteChrome.tsx`、`website/src/lib/analytics.ts` |
| `pricing_page_view` | `pricing_page_view` | 路径以 `/pricing` 结尾的页面浏览 | `page_path`、`locale` | `website/src/lib/analytics.ts` |
| `web_navigation_clicked` | `web_navigation_clicked` | 点击页眉导航链接 | `nav_item`、`locale` | `website/src/components/Header.tsx` |
| `web_language_changed` | `language_changed` | 在语言菜单选择不同语言 | `from_locale`、`to_locale` | `website/src/components/Header.tsx` |
| `web_extension_install_clicked` | `web_extension_install_clicked` | 点击 Chrome Web Store 链接 | `product_surface`、`environment`、`location`、`page_path`、`language`、`button_text` | `website/src/lib/analytics.ts`；调用见 `Header.tsx`、`Footer.tsx`、`StoreCta.tsx` |
| `web_support_clicked` | `web_support_clicked` | 点击官网 GitHub support 链接 | `location`、`page_path`、`locale`、`destination=github_issues` | `website/src/components/TrackedLinks.tsx` |
| `web_content_link_clicked` | `web_content_link_clicked` | 点击首页工具链接或指南相关链接 | `source_section`、`destination_path`、`locale` | `website/src/components/TrackedLinks.tsx` |
| `web_analytics_consent_accepted` | `web_analytics_consent_accepted` | 用户接受官网统计同意后发送；恢复已接受状态不重复发送 | `locale` | `website/src/components/AnalyticsConsentManager.tsx` |

## 对账与待确认

| 项目 | 当前结论 |
| --- | --- |
| 安装 CTA 位置 | `location` 已按页眉、页脚、首页首屏/页尾、定价页各位置、支持页和各指南页区分。点击仅表示跳转商店，不代表实际安装。 |
| 官网统计拒绝与撤回 | 未为拒绝或撤回发送分析事件，以保持现有同意门槛。 |
| 事件到达率与属性实值 | 尚未用生产环境的 Mixpanel、GA4 后台或网络请求核对。 |
| 页面浏览统计口径 | Mixpanel 与 GA4 分别由不同机制发送；使用报表前应分别核对首次同意、路由切换和刷新场景，避免跨平台直接相加。 |

## 新增事件口径

- 插件新增事件只传枚举、数量、状态和规则 ID，不传扫描页面 URL、标题、正文、图片 URL、复制内容或 AI 建议文本。
- Popup 页面读取完成事件统计当前页面真正进入可读状态；缓存恢复与实时扫描分开。旧请求被新 Tab 或新扫描取代时不计入完成或失败。
- Popup 打开 SEO Audit 事件表示 Side Panel 打开调用成功，且有问题定位时意图排队成功。图片导出事件表示浏览器下载动作已触发，不证明用户最终保存文件。
- 官网分析事件仍受用户统计同意约束。拒绝和撤回不会额外发送 Mixpanel 或 GA4 事件。
- 生产环境的 Mixpanel、GA4 事件到达、去重和字段取值仍需后台或网络请求验收。