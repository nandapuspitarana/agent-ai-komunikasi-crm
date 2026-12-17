<?php
/**
 * Plugin Name: SaaS CRM Agent Widget
 * Description: Embeds the SaaS CRM AI Agent into your WordPress site. Set your Tenant ID under Settings > CRM Agent Widget.
 * Version: 1.3
 * Author: SaaS CRM
 */

if ( ! defined( 'ABSPATH' ) ) exit;

/*
 * The tenant id has no default: the widget is only injected once a Tenant ID is saved in Settings > CRM Agent Widget
 * (or defined as SAAS_CRM_AGENT_TENANT_ID in wp-config.php). It used to fall back to "default-tenant", which sent
 * every visitor of an unconfigured site to the demo tenant.
 * The Integration page of the dashboard also offers a ready-made plugin with the tenant id already written in.
 */
const SAAS_CRM_AGENT_DEFAULT_API_URL = 'https://cb242.ceosuite.com';

function saas_crm_agent_tenant_id() {
    if ( defined( 'SAAS_CRM_AGENT_TENANT_ID' ) && SAAS_CRM_AGENT_TENANT_ID !== '' ) {
        return (string) SAAS_CRM_AGENT_TENANT_ID;
    }
    return trim( (string) get_option( 'saas_crm_agent_tenant_id', '' ) );
}

function saas_crm_agent_api_url() {
    if ( defined( 'SAAS_CRM_AGENT_API_URL' ) && SAAS_CRM_AGENT_API_URL !== '' ) {
        return untrailingslashit( (string) SAAS_CRM_AGENT_API_URL );
    }
    $url = trim( (string) get_option( 'saas_crm_agent_api_url', '' ) );
    return untrailingslashit( $url !== '' ? $url : SAAS_CRM_AGENT_DEFAULT_API_URL );
}

add_action( 'wp_footer', 'saas_crm_agent_inject_script' );
function saas_crm_agent_inject_script() {
    $tenant_id = saas_crm_agent_tenant_id();
    if ( $tenant_id === '' ) {
        return; // Not configured yet: never fall back to another tenant.
    }
    $api_url = saas_crm_agent_api_url();
    ?>
    <!-- Start of SaaS CRM Widget -->
    <script>
      window.CRM_AGENT_CONFIG = {
        tenantId: "<?php echo esc_js( $tenant_id ); ?>",
        apiUrl: "<?php echo esc_js( $api_url ); ?>"
      };
    </script>
    <script src="<?php echo esc_url( $api_url ); ?>/widget.js" defer></script>
    <!-- End of SaaS CRM Widget -->
    <?php
}

add_action( 'admin_init', 'saas_crm_agent_register_settings' );
function saas_crm_agent_register_settings() {
    register_setting( 'saas_crm_agent', 'saas_crm_agent_tenant_id', array(
        'type'              => 'string',
        'sanitize_callback' => 'saas_crm_agent_sanitize_tenant_id',
        'default'           => '',
    ) );
    register_setting( 'saas_crm_agent', 'saas_crm_agent_api_url', array(
        'type'              => 'string',
        'sanitize_callback' => 'esc_url_raw',
        'default'           => '',
    ) );
}

/** Tenant ids are UUIDs or simple slugs: keep letters, digits, '-' and '_' only. */
function saas_crm_agent_sanitize_tenant_id( $value ) {
    return preg_replace( '/[^A-Za-z0-9_-]/', '', trim( (string) $value ) );
}

add_action( 'admin_menu', 'saas_crm_agent_add_settings_page' );
function saas_crm_agent_add_settings_page() {
    add_options_page( 'CRM Agent Widget', 'CRM Agent Widget', 'manage_options', 'saas-crm-agent', 'saas_crm_agent_render_settings_page' );
}

function saas_crm_agent_render_settings_page() {
    if ( ! current_user_can( 'manage_options' ) ) {
        return;
    }
    ?>
    <div class="wrap">
      <h1>CRM Agent Widget</h1>
      <?php if ( saas_crm_agent_tenant_id() === '' ) : ?>
        <div class="notice notice-warning"><p>The widget is not shown on your site until you enter your Tenant ID (Dashboard &gt; Integration).</p></div>
      <?php endif; ?>
      <form method="post" action="options.php">
        <?php settings_fields( 'saas_crm_agent' ); ?>
        <table class="form-table" role="presentation">
          <tr>
            <th scope="row"><label for="saas_crm_agent_tenant_id">Tenant ID</label></th>
            <td>
              <input name="saas_crm_agent_tenant_id" id="saas_crm_agent_tenant_id" type="text" class="regular-text code"
                     value="<?php echo esc_attr( get_option( 'saas_crm_agent_tenant_id', '' ) ); ?>"
                     <?php disabled( defined( 'SAAS_CRM_AGENT_TENANT_ID' ) ); ?> />
              <p class="description">Copy it from the Integration page of your dashboard.</p>
            </td>
          </tr>
          <tr>
            <th scope="row"><label for="saas_crm_agent_api_url">Server URL</label></th>
            <td>
              <input name="saas_crm_agent_api_url" id="saas_crm_agent_api_url" type="url" class="regular-text code"
                     placeholder="<?php echo esc_attr( SAAS_CRM_AGENT_DEFAULT_API_URL ); ?>"
                     value="<?php echo esc_attr( get_option( 'saas_crm_agent_api_url', '' ) ); ?>"
                     <?php disabled( defined( 'SAAS_CRM_AGENT_API_URL' ) ); ?> />
              <p class="description">Leave empty to use <?php echo esc_html( SAAS_CRM_AGENT_DEFAULT_API_URL ); ?>.</p>
            </td>
          </tr>
        </table>
        <?php submit_button(); ?>
      </form>
    </div>
    <?php
}
