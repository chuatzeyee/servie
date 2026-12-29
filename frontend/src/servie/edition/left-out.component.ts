import { ChangeDetectionStrategy, Component } from '@angular/core';

/* Two cards of the tickets' settings that Servie does without. Upload keys: it takes no unattended uploads.
   The ServiceNow bookmark: the tab that it opens would be signed out. */

@Component({ selector: 'app-upload-keys', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '', styles: ':host { display: none; }' })
export class UploadKeysComponent {}

@Component({ selector: 'app-servicenow-button', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
export class ServiceNowButtonComponent {}
