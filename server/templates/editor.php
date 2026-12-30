<?php
declare(strict_types=1);
require dirname(__DIR__,2).'/src/bootstrap.php';
nt_headers();
try {
 $runtime=new \Notentica\Runtime();nt_session($runtime);$auth=new \Notentica\Auth($runtime);
 $auth->owner($auth->database(),true);
 if(isset($_SESSION['recovery_pending'])){header('Location: ../');exit;}
 session_write_close();
 header('Content-Type: text/html; charset=utf-8');readfile(dirname(__DIR__,2).'/src/editor.html');
}catch(\Notentica\Problem $e){if(in_array($e->status,[401,409],true)){header('Location: ../');exit;}http_response_code(503);echo 'Не удалось открыть сервер Notentica. Проверьте конфигурацию.';}
catch(\Throwable){http_response_code(503);echo 'База Notentica недоступна.';}
