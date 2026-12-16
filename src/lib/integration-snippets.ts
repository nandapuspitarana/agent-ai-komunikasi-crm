/**
 * Copy-paste snippets shown on the Integration page.
 */

/** A JS string literal that is also safe inside an inline <script>. */
const jsString = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c');
const attr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function buildHtmlEmbedSnippet(tenantId: string, baseUrl: string): string {
  return `<!-- Start of CeosuiteBOT Widget -->
<script>
  window.CRM_AGENT_CONFIG = {
    tenantId: ${jsString(tenantId)},
    apiUrl: ${jsString(baseUrl)}
  };
</script>
<script src="${attr(baseUrl)}/widget.js" async></script>
<!-- End of CeosuiteBOT Widget -->`;
}

/**
 * A complete WordPress plugin file. Like wp-plugin/saas-crm-agent.php, the tenant id and server URL are
 * written into the plugin itself, so it works as soon as it is activated (no settings page needed).
 */
export function buildWordPressPluginSnippet(tenantId: string, baseUrl: string): string {
  return `<?php
/**
 * Plugin Name: CeosuiteBOT Agent Widget
 * Description: Embeds the CeosuiteBOT AI Agent into your WordPress site.
 * Version: 1.1.0
 * Author: CeosuiteBOT
 */

if ( ! defined( 'ABSPATH' ) ) exit;

add_action('wp_footer', 'saas_crm_agent_inject_script');

/*********
 * Injects the CeosuiteBOT widget script into the footer.
 *********/
function saas_crm_agent_inject_script() {
    ?>
${buildHtmlEmbedSnippet(tenantId, baseUrl)}
    <?php
}
`;
}
